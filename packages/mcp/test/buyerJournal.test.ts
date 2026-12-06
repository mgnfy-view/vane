import { createHash } from 'node:crypto'

import { Pool } from 'pg'
import { custom } from 'viem'
import { expect, test, vi } from 'vitest'

import { createVane } from '@vane/sdk'

import { requireBuyerDeadline } from '../src/playbooks/clock.js'
import { transactionJournal } from '../src/shared/transactionJournal.js'

test('blocks rebroadcast at the cutoff and still reconciles the original receipt', async () => {
  const address = '0x1000000000000000000000000000000000000001'
  const hash = `0x${'1'.repeat(64)}`
  const name = 'buy_cover'
  const input = { rationale: 'Fixture decision.' }
  const requestId = 'ce4f2b6f-787e-4f55-a105-b7f21de09a1e'
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([name, input]))
    .digest('hex')
  const pool = new Pool()
  const query = vi.spyOn(pool, 'query').mockImplementation(() =>
    Promise.resolve({
      rows: [{ fingerprint, hash, signed_transaction: '0x01', settled: false }],
    }),
  )
  let receiptStatus: string | undefined
  const rpc = vi.fn(async ({ method }: { method: string }) => {
    if (method === 'eth_getBlockByNumber')
      return { number: '0x5', timestamp: '0x3e8' }
    if (method === 'eth_getTransactionByHash') return null
    if (method === 'eth_getTransactionReceipt')
      return receiptStatus
        ? {
            transactionHash: hash,
            blockNumber: '0x5',
            status: receiptStatus,
            logs: [],
          }
        : null
    throw new Error(`Unexpected RPC method ${method}`)
  })
  const sdk = createVane({
    network: 'local',
    deployment: {
      market: address,
      factory: address,
      lens: address,
      usdc: address,
    },
    transport: custom({ request: rpc }, { retryCount: 0 }),
  })
  const sign = vi.fn(async () => '0x01' as const)
  const { run } = transactionJournal({
    pool,
    chainId: 31337,
    signer: address,
    client: sdk.client.publicClient,
    sign,
    authorize: async () => undefined,
  })
  const execute = vi.fn()
  const guard = () => requireBuyerDeadline(sdk, 1000n, 1000n)

  await expect(
    run(requestId, name, input, execute, guard),
  ).rejects.toMatchObject({ code: 'buyerWindowClosed' })
  expect(query).toHaveBeenCalledWith(
    expect.stringContaining('SET settled = true'),
    [31337, address, hash],
  )
  expect(rpc).not.toHaveBeenCalledWith(
    expect.objectContaining({ method: 'eth_sendRawTransaction' }),
  )
  expect(sign).not.toHaveBeenCalled()
  expect(execute).not.toHaveBeenCalled()

  receiptStatus = '0x0'
  const reconcile = vi.fn(async () => ({}))
  await expect(
    run(requestId, name, input, execute, guard, reconcile),
  ).resolves.toEqual({
    status: 'reverted',
    tx: hash,
  })
  expect(reconcile).toHaveBeenCalledWith(hash, false)

  receiptStatus = '0x1'
  await expect(run(requestId, name, input, execute, guard)).resolves.toEqual({
    status: 'confirmed',
    tx: hash,
  })
  await pool.end()
})
