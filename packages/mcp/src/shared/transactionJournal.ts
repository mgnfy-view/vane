import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'

import { type Pool, type PoolClient } from 'pg'
import {
  type Address,
  type Hash,
  type Hex,
  keccak256,
  serializeTransaction,
  TransactionReceiptNotFoundError,
} from 'viem'

import { type UnsignedCall, type Vane, VaneError } from '@vane/sdk'

import { type Runtime } from '../createRuntime.js'

type Intent = {
  requestId: string
  fingerprint: string
  beforeBroadcast?: () => Promise<void>
}
type Entry = {
  fingerprint: string
  hash: Hash
  signed_transaction: Hex
  settled: boolean
}
type PublicClient = Vane['client']['publicClient']

/** Serialize submissions per delegate and persist signed bytes before broadcast. */
export function transactionJournal(parameters: {
  readonly pool: Pool
  readonly chainId: number
  readonly signer: Address
  readonly client: PublicClient
  readonly sign: (transaction: Hex) => Promise<Hex>
  readonly authorize: () => Promise<void>
}): {
  readonly run: NonNullable<Runtime['sharedWrite']>
  readonly submit: (call: UnsignedCall) => Promise<Hash>
} {
  const { pool, chainId, signer, client, sign, authorize } = parameters
  const active = new AsyncLocalStorage<Intent>()
  const key = [chainId, signer] as const

  const run: NonNullable<Runtime['sharedWrite']> = async (
    requestId,
    name,
    input,
    execute,
    beforeBroadcast,
    reconcile,
  ) => {
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify([name, input], (_, value: unknown) =>
          typeof value === 'bigint' ? value.toString() : value,
        ),
      )
      .digest('hex')
    const {
      rows: [existing],
    } = await pool.query<Entry>(
      `SELECT fingerprint, hash, signed_transaction, settled FROM vane_transactions
       WHERE chain_id = $1 AND signer = $2 AND request_id = $3`,
      [...key, requestId],
    )
    if (!existing) {
      await authorize()
      return active.run(
        {
          requestId,
          fingerprint,
          ...(beforeBroadcast ? { beforeBroadcast } : {}),
        },
        execute,
      )
    }
    match(existing, fingerprint)
    const receipt = await readReceipt(client, existing.hash)
    if (!receipt) {
      if (!(await knownTransaction(client, existing.hash))) {
        await authorize()
        await guardedBroadcast(existing, beforeBroadcast)
      }
      return { status: 'pending', tx: existing.hash }
    }
    await markSettled(pool, key, existing.hash)
    return {
      status: receipt.status === 'success' ? 'confirmed' : 'reverted',
      tx: existing.hash,
      ...(receipt.status === 'success' && reconcile
        ? await reconcile(existing.hash)
        : {}),
    }
  }

  async function guardedBroadcast(
    entry: Entry,
    guard: Intent['beforeBroadcast'],
  ) {
    if (guard) {
      const receipt = await readReceipt(client, entry.hash)
      if (receipt || (await knownTransaction(client, entry.hash))) return
      if (entry.settled)
        throw new VaneError(
          'The signed quote is no longer available for submission.',
          { code: 'staleQuote' },
        )
      try {
        await guard()
      } catch (error) {
        if (
          error instanceof VaneError &&
          ['buyerWindowClosed', 'staleQuote'].includes(error.code)
        )
          await markSettled(pool, key, entry.hash)
        throw error
      }
    }
    await broadcast(client, entry)
  }

  return {
    run,
    async submit(call) {
      const intent = active.getStore()
      if (!intent) throw new Error('A managed write requires its request ID.')
      const { requestId, fingerprint } = intent
      const entry = await locked(pool, key, async (connection) => {
        const {
          rows: [existing],
        } = await connection.query<Entry>(
          `SELECT fingerprint, hash, signed_transaction, settled FROM vane_transactions
           WHERE chain_id = $1 AND signer = $2 AND request_id = $3`,
          [...key, requestId],
        )
        if (existing) {
          match(existing, fingerprint)
          return existing
        }
        const {
          rows: [pending],
        } = await connection.query<Entry>(
          `SELECT fingerprint, hash, signed_transaction, settled FROM vane_transactions
           WHERE chain_id = $1 AND signer = $2 AND NOT settled`,
          [...key],
        )
        if (pending) {
          const receipt = await readReceipt(client, pending.hash)
          if (!receipt)
            throw new VaneError(
              'The delegate has an earlier transaction. Retry that request before submitting a new one.',
              { code: 'agentBusy', data: { hash: pending.hash } },
            )
          await markSettled(connection, key, pending.hash)
        }

        await intent.beforeBroadcast?.()
        const [nonce, gasPrice, balance] = await Promise.all([
          client.getTransactionCount({ address: signer, blockTag: 'pending' }),
          client.getGasPrice(),
          client.getBalance({ address: signer }),
        ])
        const gasCost = call.gas * gasPrice
        if (balance < gasCost + call.value)
          throw new VaneError(
            'Fund the delegate with gas before submitting this action.',
            {
              code: 'delegateUnfunded',
              ...(call.value === 0n
                ? { data: { gasShortfallWei: gasCost - balance } }
                : {}),
            },
          )
        const unsigned = serializeTransaction({
          type: 'legacy',
          chainId,
          nonce,
          gasPrice,
          gas: call.gas,
          to: call.to,
          data: call.data,
          value: call.value,
        })
        const signed = await sign(unsigned)
        const hash = keccak256(signed)
        await connection.query(
          `INSERT INTO vane_transactions
             (chain_id, signer, request_id, fingerprint, hash, signed_transaction)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [...key, requestId, fingerprint, hash, signed],
        )
        return { fingerprint, hash, signed_transaction: signed, settled: false }
      })
      await guardedBroadcast(entry, intent.beforeBroadcast)
      return entry.hash
    },
  }
}

function match(entry: Entry, fingerprint: string) {
  if (entry.fingerprint !== fingerprint)
    throw new VaneError(
      'This request ID is already bound to a different write.',
      { code: 'requestConflict' },
    )
}

async function readReceipt(client: PublicClient, hash: Hash) {
  try {
    return await client.getTransactionReceipt({ hash })
  } catch (error) {
    if (error instanceof TransactionReceiptNotFoundError) return undefined
    throw error
  }
}

async function broadcast(client: PublicClient, entry: Entry) {
  try {
    await client.sendRawTransaction({
      serializedTransaction: entry.signed_transaction,
    })
  } catch (error) {
    // The relay may already have accepted these exact bytes. Never sign a replacement here.
    const known = await knownTransaction(client, entry.hash)
    if (!known) {
      throw new VaneError(
        'Check this transaction or retry with the same request ID.',
        {
          code: 'confirmationPending',
          data: { hash: entry.hash },
          cause: error,
        },
      )
    }
  }
}

async function knownTransaction(client: PublicClient, hash: Hash) {
  return client.getTransaction({ hash }).catch(() => undefined)
}

async function markSettled(
  connection: Pool | PoolClient,
  key: readonly [number, Address],
  hash: Hash,
) {
  await connection.query(
    'UPDATE vane_transactions SET settled = true WHERE chain_id = $1 AND signer = $2 AND hash = $3',
    [...key, hash],
  )
}

async function locked<Result>(
  pool: Pool,
  key: readonly [number, Address],
  action: (client: PoolClient) => Promise<Result>,
) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock($1, hashtext($2))', [
      ...key,
    ])
    const result = await action(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}
