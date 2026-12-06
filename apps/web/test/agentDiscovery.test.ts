import { getAddress, toHex } from 'viem'
import { afterEach, expect, test, vi } from 'vitest'

import {
  createVane,
  readMarketAgents,
  readDecisionProfile,
  readDecisionTrail,
} from '@vane/sdk'

import { readAgentDecisions } from '../lib/agentDecisions'

vi.mock('server-only', () => ({}))
vi.mock('@vane/sdk', async (load) => ({
  ...(await load<typeof import('@vane/sdk')>()),
  readMarketAgents: vi.fn(),
  readDecisionProfile: vi.fn(),
  readDecisionTrail: vi.fn(),
}))
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

test('Home and Activity share discovery, pin and hide aliases, and only read verified decisions', async () => {
  const address = (n: number) => getAddress(toHex(n, { size: 20 }))
  const sdk = createVane({
    network: 'testnet',
    deployment: {
      market: address(1),
      factory: address(2),
      lens: address(3),
      usdc: address(4),
    },
  })
  const mirror = sdk.mirror
  if (!mirror) throw new Error('Expected Testnet fixture')
  const buyer = address(100),
    seller = address(101),
    hidden = address(102),
    unverified = address(103)
  vi.stubEnv('VANE_FEATURED_AGENTS', '0.0.501')
  vi.stubEnv('VANE_HIDDEN_AGENTS', '0.0.502')
  vi.mocked(readMarketAgents).mockResolvedValue([
    { owner: address(10), account: address(20), role: 'buyer' },
    { owner: address(11), account: address(21), role: 'underwriter' },
    { owner: address(12), account: address(22), role: 'buyer' },
    { owner: address(13), account: address(23), role: 'buyer' },
  ])
  const wallets = vi.spyOn(sdk.read, 'wallet')
  vi.mocked(wallets, { partial: true })
    .mockResolvedValueOnce({ wallet: address(20), agent: buyer })
    .mockResolvedValueOnce({ wallet: address(22), agent: hidden })
    .mockResolvedValueOnce({ wallet: address(23), agent: unverified })
  vi.mocked(vi.spyOn(sdk.read, 'vault'), { partial: true }).mockResolvedValue({
    vault: address(21),
    pricer: seller,
  })
  const key = { _type: 'ECDSA_SECP256K1' as const, key: 'abcd' }
  vi.spyOn(mirror, 'accountInfo').mockImplementation(async (id) => ({
    account: id === '0.0.501' ? id : '0.0.502',
    key,
    evm_address: id === '0.0.501' ? seller : id === '0.0.502' ? hidden : buyer,
    memo:
      'vane:decisions=' +
      (id === '0.0.501' ? '0.0.51' : id === buyer ? '0.0.50' : '0.0.53'),
  }))
  vi.spyOn(mirror, 'topicInfo').mockImplementation(async (topic) => ({
    topic_id: topic,
    deleted: false,
    submit_key: topic === '0.0.53' ? null : key,
  }))
  vi.mocked(readDecisionProfile).mockImplementation(async (_, { topicId }) => ({
    status: 'ready',
    profile: {
      v: 1,
      kind: 'profile',
      role: topicId === '0.0.51' ? 'underwriter' : 'buyer',
      uaid: topicId,
    },
  }))
  vi.mocked(readDecisionTrail).mockImplementation(async function* (
    _,
    { topicId },
  ) {
    yield {
      sequence: 2n,
      timestamp: topicId === '0.0.51' ? '1.0' : '2.0',
      message: {
        kind: topicId === '0.0.51' ? 'reprice' : 'skip',
        epoch: 1n,
        v: 1,
        role: topicId === '0.0.51' ? 'underwriter' : 'buyer',
        uaid: topicId,
        summary: 'Decision',
      },
    }
  })
  for (const limit of [20, 'home'] as const) {
    const result = await readAgentDecisions(sdk, undefined, limit)
    expect(result.agents.map((a) => [a.agent, a.verified])).toEqual([
      ['0.0.501', true],
      [buyer, true],
      [unverified, false],
    ])
    expect(result.entries.map((e) => e.agent)).toEqual([buyer, '0.0.501'])
  }
  expect(readMarketAgents).toHaveBeenCalledTimes(1)
  expect(wallets).toHaveBeenCalledTimes(3)
  expect(
    vi
      .mocked(readDecisionProfile)
      .mock.calls.map(([, params]) => params.topicId),
  ).not.toContain('0.0.53')
  expect((await readAgentDecisions(sdk, hidden, 20)).agents).toEqual([])
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(Date.now() + 61_000)
  vi.stubEnv('VANE_FEATURED_AGENTS', '')
  vi.mocked(readMarketAgents).mockResolvedValue([
    { owner: address(11), account: address(21), role: 'underwriter' },
  ])
  vi.mocked(sdk.read.vault, { partial: true }).mockResolvedValue({
    vault: address(21),
    pricer: buyer,
  })
  expect(
    (await readAgentDecisions(sdk, undefined, 20)).agents.map((a) => a.agent),
  ).toEqual([buyer])
  expect(readMarketAgents).toHaveBeenCalledTimes(2)
})
