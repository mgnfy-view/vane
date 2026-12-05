import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  airdrop: vi.fn(),
  mine: vi.fn(),
  reportPrice: vi.fn(),
  runtime: vi.fn(),
  setTime: vi.fn(),
}))

vi.mock('../lib/webRuntime', () => ({ webRuntime: mocks.runtime }))
vi.mock('../lib/airdropLocal', () => ({ airdropLocal: mocks.airdrop }))
vi.mock('../lib/localDev', async (original) => ({
  ...(await original<typeof import('../lib/localDev')>()),
  reportLocalPrice: mocks.reportPrice,
}))
vi.mock('viem', async (original) => ({
  ...(await original<typeof import('viem')>()),
  createTestClient: () => ({
    setNextBlockTimestamp: mocks.setTime,
    mine: mocks.mine,
  }),
}))

import { GET, POST } from '../app/api/local-dev/route'

const origin = 'http://127.0.0.1:3000'
const endpoint = `${origin}/api/local-dev`
const rpcUrl = 'http://127.0.0.1:8545'
const address = '0x1000000000000000000000000000000000000001'
const usdc = '0x1000000000000000000000000000000000000002'
const market = '0x1000000000000000000000000000000000000003'

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('VANE_ENV', 'local')
  vi.stubEnv('VANE_LOCAL_DEV_REPORTER', address)
  mocks.runtime.mockResolvedValue(localRuntime())
})

afterEach(() => vi.unstubAllEnvs())

test('shows balances and the next strictly future phase boundaries', async () => {
  const response = await GET(new Request(`${endpoint}?address=${address}`))

  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({
    timestamp: '1000',
    epoch: '0',
    phase: 'Sale',
    boundaries: { sale: '1600', cover: '1100', coverEnd: '1700' },
    feeds: [
      {
        address: market,
        provider: 'Vane local',
        modelId: 'local-compute',
        price: '2.45',
      },
    ],
    account: { address, eth: '2', usdc: '10.5' },
  })
})

test('keeps mutations unavailable on Testnet, a foreign origin, and a mismatched relay', async () => {
  const request = () =>
    post({ action: 'airdrop', asset: 'eth', address, amount: '1' })

  vi.stubEnv('VANE_ENV', 'testnet')
  expect((await POST(request())).status).toBe(404)
  expect(mocks.runtime).not.toHaveBeenCalled()

  vi.stubEnv('VANE_ENV', 'local')
  expect(
    (
      await POST(
        post(
          { action: 'airdrop', asset: 'eth', address, amount: '1' },
          'https://example.org',
        ),
      )
    ).status,
  ).toBe(404)
  expect(
    (await GET(new Request('http://other.example/api/local-dev'))).status,
  ).toBe(404)

  mocks.runtime.mockResolvedValue(localRuntime(296))
  expect((await POST(request())).status).toBe(400)
  expect(mocks.airdrop).not.toHaveBeenCalled()
})

test('credits the selected asset with exact base units and rejects rounded amounts', async () => {
  expect(
    (
      await POST(
        post({
          action: 'airdrop',
          asset: 'usdc',
          address,
          amount: '1.0000001',
        }),
      )
    ).status,
  ).toBe(400)
  expect(mocks.airdrop).not.toHaveBeenCalled()

  expect(
    (
      await POST(
        post({ action: 'airdrop', asset: 'usdc', address, amount: '1.25' }),
      )
    ).status,
  ).toBe(200)
  expect(mocks.airdrop).toHaveBeenCalledWith({
    rpcUrl,
    usdc,
    asset: 'usdc',
    address,
    amount: 1_250_000n,
  })
  expect(
    (
      await POST(
        post({ action: 'airdrop', asset: 'eth', address, amount: '2.5' }),
      )
    ).status,
  ).toBe(200)
  expect(mocks.airdrop).toHaveBeenLastCalledWith({
    rpcUrl,
    usdc,
    asset: 'eth',
    address,
    amount: 2_500_000_000_000_000_000n,
  })
})

test('matches the browser origin to the loopback host when Next normalizes its request URL', async () => {
  const response = await POST(
    new Request('http://localhost:3000/api/local-dev', {
      method: 'POST',
      headers: {
        Host: '127.0.0.1:3000',
        Origin: origin,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'airdrop',
        asset: 'eth',
        address,
        amount: '1',
      }),
    }),
  )
  expect(response.status).toBe(200)
  expect(mocks.airdrop).toHaveBeenCalledOnce()
})

test('advances and mines a block for a phase jump or a positive offset', async () => {
  expect((await POST(post({ action: 'advance', seconds: '-1' }))).status).toBe(
    400,
  )
  expect(mocks.setTime).not.toHaveBeenCalled()

  expect((await POST(post({ action: 'advance', phase: 'sale' }))).status).toBe(
    200,
  )
  expect(mocks.setTime).toHaveBeenLastCalledWith({ timestamp: 1600n })
  expect(
    (await POST(post({ action: 'advance', phase: 'coverEnd' }))).status,
  ).toBe(200)
  expect(mocks.setTime).toHaveBeenLastCalledWith({ timestamp: 1700n })
  expect((await POST(post({ action: 'advance', seconds: '45' }))).status).toBe(
    200,
  )
  expect(mocks.setTime).toHaveBeenLastCalledWith({ timestamp: 1045n })
  expect(mocks.mine).toHaveBeenCalledTimes(3)
})

test('publishes test feed prices in USDC base units', async () => {
  expect(
    (await POST(post({ action: 'price', feed: market, price: '2.45' }))).status,
  ).toBe(200)
  expect(mocks.reportPrice).toHaveBeenCalledWith(
    expect.objectContaining({ reporter: address, rpcUrl }),
    {
      feed: market,
      priceUsdc: 2_450_000n,
    },
  )
})

function post(body: object, requestOrigin = origin) {
  return new Request(endpoint, {
    method: 'POST',
    headers: { Origin: requestOrigin, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function localRuntime(relayChainId = 31337) {
  return {
    status: 'ready',
    localRpcUrl: rpcUrl,
    sdk: {
      client: {
        network: 'local',
        chain: { id: 31337 },
        deployment: { market, usdc },
        publicClient: {
          getChainId: async () => relayChainId,
          request: async () => 'anvil/test',
          getBlock: async () => ({ timestamp: 1000n }),
          getBalance: async () => 2_000_000_000_000_000_000n,
          readContract: async ({ functionName }: { functionName: string }) => {
            if (functionName === 'epochTimes') return [1000n, 1100n, 1700n]
            if (functionName === 'coverDuration') return 600n
            if (functionName === 'balanceOf') return 10_500_000n
            throw new Error('Unexpected contract read.')
          },
        },
      },
      read: {
        epoch: async () => ({ epoch: 0n, phase: 1 }),
        feeds: async () => [
          {
            feed: market,
            provider: 'Vane local',
            modelId: 'local-compute',
            currentPrice: 2_450_000n,
          },
        ],
      },
    },
  }
}
