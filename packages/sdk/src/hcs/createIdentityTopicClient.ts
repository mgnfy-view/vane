import {
  AccountId,
  AccountUpdateTransaction,
  Client,
  type PrivateKey,
  Status,
  TopicCreateTransaction,
  TopicMessageSubmitTransaction,
  TransactionId,
  type TransactionReceipt,
  TransactionReceiptQuery,
} from '@hiero-ledger/sdk'
import { type Address, isAddressEqual } from 'viem'

import { hederaEntityIdSchema } from '../constants/decisionTopic.js'
import { networks } from '../constants/networks.js'
import { VaneError } from '../errors/VaneError.js'
import { makeMirror } from '../makeMirror.js'
import { createDecisionSetupClient } from './createDecisionSetupClient.js'
import { readAgentAccountMemo } from './readAgentAccountMemo.js'
import { readIdentityTopicTransaction } from './readIdentityTopicTransaction.js'
import { type DecisionSetupClient } from './setupDecisionTopic.js'

/** A native transaction restricted to preparing and publishing an identity topic. */
export type IdentityTopicTransaction =
  | { readonly action: 'prepare' }
  | {
      readonly action: 'profile'
      readonly topicId: string
      readonly bytes: Uint8Array
    }
  | { readonly action: 'memo'; readonly memo: string }

type DecisionTransaction = {
  readonly action: 'decision'
  readonly topicId: string
  readonly bytes: Uint8Array
}
type TopicTransaction = IdentityTopicTransaction | DecisionTransaction

/** Evidence for the exact native transaction ID. */
export type IdentityTopicReceipt =
  | {
      readonly status: 'confirmed'
      readonly topicId?: string
      readonly sequence?: bigint
    }
  | { readonly status: 'inactive' }
  | { readonly status: 'pending' }

type TopicClient<Transaction extends TopicTransaction> = Pick<
  DecisionSetupClient,
  'topicSequence' | 'readProfile'
> & {
  /** Consensus account memo read after verifying the delegate's native key. */
  readonly accountMemo: string
  /** Reserve a transaction ID for the caller to persist before submission. */
  readonly transactionId: () => string
  /** Submit or reconcile the same transaction ID until the result is known. */
  readonly confirm: (
    id: string,
    transaction: Transaction,
    isRetry?: boolean,
  ) => Promise<IdentityTopicReceipt>
  /** Close the delegate's native network connections. */
  readonly close: () => void
}

/** Native HCS identity operations for a verified Hedera Testnet delegate. */
export type IdentityTopicClient = TopicClient<IdentityTopicTransaction>

/** Native HCS decision submission for a verified Hedera Testnet delegate. */
export type DecisionTopicClient = TopicClient<DecisionTransaction>

const transactionDurationSec = 120
const transactionNames = {
  prepare: 'CONSENSUSCREATETOPIC',
  profile: 'CONSENSUSSUBMITMESSAGE',
  decision: 'CONSENSUSSUBMITMESSAGE',
  memo: 'CRYPTOUPDATEACCOUNT',
} as const

/** Resolve the funded EVM alias and confirm that its native key matches. */
export async function createIdentityTopicClient(
  address: Address,
  agentKey: PrivateKey,
  action: IdentityTopicTransaction['action'],
): Promise<IdentityTopicClient> {
  return openTopicClient<IdentityTopicTransaction>(address, agentKey, action)
}

/** Resolve the delegate account for idempotent decision publication. */
export async function createDecisionTopicClient(
  address: Address,
  agentKey: PrivateKey,
): Promise<DecisionTopicClient> {
  return openTopicClient<DecisionTransaction>(address, agentKey, 'decision')
}

async function openTopicClient<Transaction extends TopicTransaction>(
  address: Address,
  agentKey: PrivateKey,
  action: Transaction['action'],
): Promise<TopicClient<Transaction>> {
  if (!isAddressEqual(address, `0x${agentKey.publicKey.toEvmAddress()}`)) {
    throw new VaneError('The delegate key does not match its EVM alias.', {
      code: 'invalidAgentKey',
    })
  }
  const mirror = makeMirror(networks.testnet.mirrorUrl)
  const mirrorAccount = await mirror.accountInfo(address)
  if (!mirrorAccount)
    throw new VaneError(
      'Fund the delegate with Testnet HBAR and wait for its account to index.',
      {
        code: 'identityDelegateUnfunded',
      },
    )
  const account = AccountId.fromString(mirrorAccount.account)
  const client = Client.forTestnet()
    .setOperator(account, agentKey)
    .setRequestTimeout(10_000)
    .setMaxAttempts(3)
    .setDefaultRegenerateTransactionId(false)

  try {
    let isHollow = false
    const accountMemo = await readAgentAccountMemo(
      client,
      account,
      agentKey,
    ).catch((error: unknown) => {
      if (action !== 'prepare') throw error

      // A funded EVM alias can have no key until its first signed transaction.
      if (
        !mirrorAccount.evm_address ||
        !isAddressEqual(mirrorAccount.evm_address, address) ||
        mirrorAccount.key !== null
      ) {
        throw error
      }
      isHollow = true
      return mirrorAccount.memo
    })
    const { topicSequence, readProfile } = createDecisionSetupClient(
      client,
      account,
      agentKey,
    )

    return {
      accountMemo,
      topicSequence,
      readProfile,
      transactionId: () => TransactionId.generate(account).toString(),
      async confirm(id, transaction, isRetry) {
        if (transaction.action !== action)
          throw new TypeError('The identity operation changed.')

        const receipt = await confirm(
          client,
          account,
          agentKey,
          id,
          transaction,
          isRetry,
          isHollow,
        )
        if (isHollow && receipt.status === 'confirmed') {
          await readAgentAccountMemo(client, account, agentKey)
        }
        return receipt
      },
      close: () => client.close(),
    }
  } catch (error) {
    client.close()
    throw error
  }
}

async function confirm(
  client: Client,
  account: AccountId,
  agentKey: PrivateKey,
  id: string,
  input: TopicTransaction,
  isRetry = false,
  isHollow = false,
): Promise<IdentityTopicReceipt> {
  const transactionId = TransactionId.fromString(id)
  const { validStart } = transactionId
  if (transactionId.accountId?.toString() !== account.toString() || !validStart)
    throw new TypeError('The identity transaction has the wrong native payer.')

  const expiresSec =
    validStart.seconds.toBigInt() + BigInt(transactionDurationSec)
  const validNanos = validStart.nanos.toString().padStart(9, '0')
  if (
    BigInt(Date.now()) >=
    expiresSec * 1_000n + validStart.nanos.toBigInt() / 1_000_000n
  ) {
    return readIdentityTopicTransaction({
      transactionId: `${account}-${validStart.seconds}-${validNanos}`,
      transactionName: transactionNames[input.action],
      expiresAt: `${expiresSec}.${validNanos}`,
    })
  }

  if (isRetry) {
    const previous = await readReceipt(client, transactionId)
    if (previous) return receiptResult(previous)
  }

  const transaction = buildTransaction(account, agentKey, input)
    .setTransactionId(transactionId)
    .setTransactionValidDuration(transactionDurationSec)
    .setRegenerateTransactionId(false)
    .freezeWith(client)

  // Hedera resolves a hollow payer from the full ECDSA public key prefix.
  if (isHollow) await transaction.sign(agentKey)

  try {
    await transaction.execute(client)
  } catch {
    // A timed-out submission can still reach consensus under the persisted ID.
  }

  return receiptResult(await readReceipt(client, transactionId))
}

function readReceipt(client: Client, transactionId: TransactionId) {
  return new TransactionReceiptQuery()
    .setTransactionId(transactionId)
    .setValidateStatus(false)
    .execute(client)
    .catch(() => undefined)
}

function receiptResult(
  receipt: TransactionReceipt | undefined,
): IdentityTopicReceipt {
  if (receipt?.status !== Status.Success) return { status: 'pending' }

  return {
    status: 'confirmed',
    ...(receipt.topicId && { topicId: receipt.topicId.toString() }),
    ...(receipt.topicSequenceNumber && {
      sequence: receipt.topicSequenceNumber.toBigInt(),
    }),
  }
}

function buildTransaction(
  account: AccountId,
  agentKey: PrivateKey,
  input: TopicTransaction,
) {
  switch (input.action) {
    case 'prepare':
      return new TopicCreateTransaction().setSubmitKey(agentKey.publicKey)
    case 'profile':
    case 'decision':
      return new TopicMessageSubmitTransaction()
        .setTopicId(hederaEntityIdSchema.parse(input.topicId))
        .setMessage(input.bytes)
        .setMaxChunks(1)
    case 'memo':
      return new AccountUpdateTransaction()
        .setAccountId(account)
        .setAccountMemo(input.memo)
  }
}
