import { refresh } from 'next/cache'
import { getAddress, toHex } from 'viem'
import { afterEach, expect, test, vi } from 'vitest'

import { createVane, readMarketAgents } from '@vane/sdk'

import { refreshActivity } from '../app/activity/refreshActivity'
import { activityFeedLimit, readAgentDecisions } from '../lib/agentDecisions'
import { webRuntime } from '../lib/webRuntime'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ refresh: vi.fn() }))
vi.mock('../lib/webRuntime', () => ({ webRuntime: vi.fn() }))
vi.mock('@vane/sdk', async (load) => ({
  ...(await load<typeof import('@vane/sdk')>()),
  readMarketAgents: vi.fn(),
}))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function fixture(id: number) {
  const account = getAddress(toHex(id, { size: 20 }))
  vi.stubEnv('VANE_FEATURED_AGENTS', account)
  vi.stubEnv('VANE_HIDDEN_AGENTS', '')
  const sdk = createVane({
    network: 'testnet',
    deployment: {
      market: account,
      factory: account,
      lens: account,
      usdc: account,
    },
  })
  if (!sdk.mirror) throw new Error('Expected Testnet fixture')
  const accountInfo = vi
    .spyOn(sdk.mirror, 'accountInfo')
    .mockResolvedValue(undefined)
  const scan = vi.mocked(readMarketAgents).mockReset().mockResolvedValue([])
  return {
    sdk,
    account,
    accountInfo,
    scan,
    feed: () => readAgentDecisions(sdk, undefined, activityFeedLimit),
  }
}

test('retries failed discovery and partial feeds on the next request', async () => {
  const { feed, scan, accountInfo } = fixture(11)
  scan.mockRejectedValueOnce(new Error('Mirror offline'))
  expect((await feed()).notice).toMatch(/temporarily unavailable/)
  accountInfo.mockRejectedValueOnce(new Error('Trail offline'))
  expect((await feed()).notice).toMatch(/temporarily unavailable/)
  expect((await feed()).notice).toBeUndefined()
  expect(scan).toHaveBeenCalledTimes(2)
  expect(accountInfo).toHaveBeenCalledTimes(3)
})

test('concurrent requests share an in-flight read and reuse it for 30 seconds after completion', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const { feed, accountInfo } = fixture(12)
  const first = feed()
  vi.setSystemTime(Date.now() + 31_000)
  expect(feed()).toBe(first)
  await first
  vi.setSystemTime(Date.now() + 29_999)
  expect(feed()).toBe(first)
  vi.setSystemTime(Date.now() + 1)
  await feed()
  expect(accountInfo).toHaveBeenCalledTimes(2)
})

test('Activity Refresh bypasses the completed feed and keeps successful discovery cached', async () => {
  const { sdk, feed, accountInfo, scan } = fixture(13)
  vi.mocked(webRuntime, { partial: true }).mockResolvedValue({
    status: 'ready',
    sdk,
  })
  const previous = await feed()
  await refreshActivity()
  expect(refresh).toHaveBeenCalledOnce()
  const current = await feed()
  expect(current).not.toBe(previous)
  expect(await feed()).toBe(current)
  expect(accountInfo).toHaveBeenCalledTimes(2)
  expect(scan).toHaveBeenCalledOnce()
})

test('explicit lookups always fetch and leave the default feed cached', async () => {
  const { sdk, account, feed, accountInfo } = fixture(14)
  const previous = await feed()
  await Promise.all([
    readAgentDecisions(sdk, account, 20),
    readAgentDecisions(sdk, account, 20),
  ])
  expect(await feed()).toBe(previous)
  expect(accountInfo).toHaveBeenCalledTimes(3)
})
