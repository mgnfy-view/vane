import { keccak256, pad, toEventSelector, toHex } from 'viem'
import { expect, test, vi } from 'vitest'

import { readMarketAgents } from '../src/actions/read/readMarketAgents.js'
import { type MirrorContractLog } from '../src/makeMirror.js'
import { agent, deployment, owner, sdk, vault, wallet } from './fixtures.js'

const tx = keccak256(toHex('creation'))
function creation(buyer: boolean, timestamp: string): MirrorContractLog {
  const name = buyer ? 'WalletCreated' : 'VaultCreated'
  return {
    address: buyer ? deployment.factory : deployment.market,
    data: '0x',
    timestamp,
    index: 0,
    transaction_hash: tx,
    topics: [
      toEventSelector(`${name}(address,address,address)`),
      pad(owner),
      pad(buyer ? wallet : vault),
      pad(agent),
    ],
  }
}

test('merges factory and market creations by consensus time before limiting', async () => {
  if (!sdk.mirror) throw new Error('Expected Testnet fixture')
  vi.spyOn(sdk.mirror, 'contractLogs').mockImplementation(
    async function* (address) {
      if (address === deployment.market) {
        yield { ...creation(true, '11.0'), address }
        yield creation(false, '10.01')
      } else yield creation(true, '10.1')
    },
  )
  expect(await readMarketAgents(sdk.client, { limit: 2 })).toEqual([
    { owner, account: wallet, role: 'buyer' },
    { owner, account: vault, role: 'underwriter' },
  ])
  expect(await readMarketAgents(sdk.client, { limit: 1 })).toEqual([
    { owner, account: wallet, role: 'buyer' },
  ])
  vi.restoreAllMocks()
})

test('falls back to descending RPC ranges when Mirror Node fails', async () => {
  if (!sdk.mirror) throw new Error('Expected Testnet fixture')
  vi.spyOn(sdk.mirror, 'contractLogs').mockImplementation(() => {
    throw new Error('Mirror unavailable')
  })
  vi.spyOn(sdk.client.publicClient, 'getBlockNumber').mockResolvedValue(150n)
  const getLogs = vi
    .spyOn(sdk.client.publicClient, 'getLogs')
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([])
  expect(await readMarketAgents(sdk.client, { limit: 1 })).toEqual([])
  expect(
    getLogs.mock.calls.map(([range]) => [range?.fromBlock, range?.toBlock]),
  ).toEqual([
    [23n, 150n],
    [0n, 22n],
  ])
  vi.restoreAllMocks()
})
