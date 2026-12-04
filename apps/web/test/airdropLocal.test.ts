import { encodeAbiParameters, type Hex, toHex } from 'viem'
import { afterEach, expect, test, vi } from 'vitest'

import { hederaFork } from '../../../scripts/hederaFork'
import { airdropLocal } from '../lib/airdropLocal'

vi.mock('server-only', () => ({}))

const recipient = '0x1234567890123456789012345678901234123456'
const options = {
  rpcUrl: 'http://127.0.0.1:8545',
  usdc: hederaFork.usdc,
  address: recipient,
} as const

afterEach(() => vi.unstubAllGlobals())

test('rejects remote URLs without sending a request', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)

  await expect(
    airdropLocal({
      ...options,
      rpcUrl: 'https://testnet.example',
      asset: 'eth',
      amount: 1n,
    }),
  ).rejects.toMatchObject({ code: 'invalidFaucetRpc' })

  expect(fetch).not.toHaveBeenCalled()
})

test.each([
  { chain: 296, version: 'anvil/v1.7.1' },
  { chain: 31337, version: 'mock/v1.0.0' },
])(
  'rejects writes to chain $chain served by $version',
  async ({ chain, version }) => {
    const { writes } = mockAnvil({ chain, version })

    await expect(
      airdropLocal({ ...options, asset: 'eth', amount: 1n }),
    ).rejects.toMatchObject({
      code: 'invalidFaucetChain',
    })

    expect(writes).toEqual([])
  },
)

test('adds simultaneous ETH credits to the existing balance', async () => {
  const { writes } = mockAnvil()

  await Promise.all([
    airdropLocal({ ...options, asset: 'eth', amount: 100n }),
    airdropLocal({ ...options, asset: 'eth', amount: 200n }),
  ])

  expect(writes).toEqual([
    { method: 'anvil_setBalance', params: [recipient, '0x6d'] },
    { method: 'anvil_setBalance', params: [recipient, '0x135'] },
  ])
})

test.each([false, true])(
  'associates and credits USDC without changing ETH when upstream account exists = %s',
  async (exists) => {
    const { writes, balanceSlot, associationSlot } = mockAnvil({ exists })

    await airdropLocal({ ...options, asset: 'usdc', amount: 1_000_000n })
    await airdropLocal({ ...options, asset: 'usdc', amount: 2_000_000n })

    expect(writes).toEqual([
      {
        method: 'anvil_setStorageAt',
        params: [hederaFork.usdc, associationSlot, toHex(1n, { size: 32 })],
      },
      {
        method: 'anvil_setStorageAt',
        params: [hederaFork.usdc, balanceSlot, toHex(1_000_023n, { size: 32 })],
      },
      {
        method: 'anvil_setStorageAt',
        params: [hederaFork.usdc, associationSlot, toHex(1n, { size: 32 })],
      },
      {
        method: 'anvil_setStorageAt',
        params: [hederaFork.usdc, balanceSlot, toHex(3_000_023n, { size: 32 })],
      },
    ])
  },
)

test('rejects USDC credits if the fork token uses a different balance slot', async () => {
  const { writes } = mockAnvil({ ignoresBalanceOverride: true })

  await expect(
    airdropLocal({ ...options, asset: 'usdc', amount: 1n }),
  ).rejects.toMatchObject({
    code: 'unsupportedFaucetUsdc',
  })

  expect(writes).toEqual([])
})

function mockAnvil(
  config: {
    readonly chain?: number
    readonly version?: string
    readonly exists?: boolean
    readonly ignoresBalanceOverride?: boolean
  } = {},
) {
  const {
    chain = 31337,
    version = 'anvil/v1.7.1',
    exists = false,
    ignoresBalanceOverride,
  } = config
  const accountId = exists ? 128 : 0x123456
  const suffix = toHex(accountId, { size: 28 }).slice(2)
  const balanceSlot = `0x70a08231${suffix}`
  const associationSlot = `0x4d8fdd6d${suffix}`
  let balanceHbar = '0x9'
  let balanceUsdc = toHex(23n, { size: 32 })
  const writes: { method: string; params: string[] }[] = []

  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    expect(init.redirect).toBe('error')
    const { id, method, params } = JSON.parse(String(init.body))
    const respond = (result: unknown) =>
      Response.json({ jsonrpc: '2.0', id, result })
    if (method === 'eth_chainId') return respond(toHex(chain))
    if (method === 'web3_clientVersion') return respond(version)
    if (method === 'eth_getBalance') return respond(balanceHbar)
    if (method === 'anvil_setBalance') {
      writes.push({ method, params })
      balanceHbar = params[1]
      return respond(null)
    }
    if (method === 'anvil_setStorageAt') {
      writes.push({ method, params })
      if (params[1] === balanceSlot) balanceUsdc = params[2]
      return respond(null)
    }
    if (method !== 'eth_call') throw new Error(`Unexpected method ${method}`)

    const [call, , override] = params
    const selector = call.data.slice(0, 10)
    if (selector === '0xe0b490f7') {
      expect(call.to).toBe(hederaFork.hts)
      expect(call.data.endsWith(recipient.slice(2))).toBe(true)
      return respond(
        encodeAbiParameters(
          [{ type: 'uint32' }, { type: 'bool' }],
          [accountId, exists],
        ),
      )
    }
    expect(call.to).toBe(hederaFork.usdc)
    if (selector === '0x95d89b41')
      return respond(encodeAbiParameters([{ type: 'string' }], ['USDC']))
    if (selector === '0x313ce567') return respond(toHex(6, { size: 32 }))
    if (selector === '0x0a754de6') {
      expect(call.from).toBe(recipient)
      return respond(toHex(1n, { size: 32 }))
    }
    if (selector === '0x70a08231') {
      expect(call.data.endsWith(recipient.slice(2))).toBe(true)
      const overriddenBalance: Hex | undefined =
        override?.[hederaFork.usdc]?.stateDiff?.[balanceSlot]
      return respond(
        ignoresBalanceOverride
          ? balanceUsdc
          : (overriddenBalance ?? balanceUsdc),
      )
    }
    throw new Error(`Unexpected call ${selector}`)
  })

  return { writes, balanceSlot, associationSlot }
}
