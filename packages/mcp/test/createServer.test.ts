import { Pool } from 'pg'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import {
  decodeFunctionData,
  encodeErrorResult,
  encodeFunctionResult,
  type Hex,
  toHex,
} from 'viem'
import { expect, test, vi } from 'vitest'
import { z } from 'zod'

import { abis, createVane } from '@vane/sdk'

import { verifyApprovalPayload } from '../src/approval/index.js'
import { createRuntime, type Runtime } from '../src/createRuntime.js'
import { createServer } from '../src/createServer.js'
import { playbookStore } from '../src/shared/playbookStore.js'
import { startHttp } from '../src/startHttp.js'

const deployment = {
  market: '0x1000000000000000000000000000000000000001',
  factory: '0x1000000000000000000000000000000000000002',
  lens: '0x1000000000000000000000000000000000000003',
  usdc: '0x1000000000000000000000000000000000000004',
} as const
const owner = '0x1000000000000000000000000000000000000005' as const
const secret = 'test-secret-that-is-over-thirty-two-characters'
const approvalId = 'A'.repeat(22)
const localKey = `0x${'12'.repeat(32)}` as const

test('lists role-specific tools and exposes owner approvals without the opposite role’s writes', async () => {
  const buyer = makeRuntime('buyer')
  const pricer = makeRuntime('underwriter')
  const observer = makeRuntime('readonly')

  const buyerTools = await listTools(buyer)
  const pricerTools = await listTools(pricer)
  const observerTools = await listTools(observer)

  expect(buyerTools).toEqual(
    expect.arrayContaining([
      'buy_cover',
      'get_wallet',
      'setup_wallet',
      'fund_delegate_gas',
      'set_limits',
    ]),
  )
  expect(buyerTools).not.toContain('post_prices')
  expect(buyerTools).not.toContain('withdraw_unlocked')
  expect(pricerTools).toEqual(
    expect.arrayContaining([
      'post_prices',
      'get_exposure',
      'settle_batch',
      'fund_delegate_gas',
      'withdraw_unlocked',
    ]),
  )
  expect(pricerTools).not.toContain('buy_cover')
  expect(observerTools).toContain('quote_cover')
  expect(observerTools).not.toContain('set_limits')
  expect(observerTools).not.toContain('pause_sales')
  expect(observerTools).not.toContain('fund_delegate_gas')
})

test.each(['buyer', 'underwriter'] as const)(
  'issues a gas-only owner approval for the active %s delegate',
  async (role) => {
    const runtime = makeRuntime(role)
    const signer = runtime.signer
    if (!signer) throw new Error('Missing test delegate')
    const now = 1000n
    let expiry = now + 60n
    const put = vi.fn(
      async (_signed: { payload: string; signature: string }) => approvalId,
    )
    const client = await connect({
      ...runtime,
      approval: { secret, url: 'http://127.0.0.1:3000', put },
    })
    const relay = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (_url, options) => {
        const { id, method, params } = JSON.parse(String(options?.body))
        if (method === 'eth_getBlockByNumber')
          return Response.json({
            id,
            jsonrpc: '2.0',
            result: { number: '0x1', timestamp: toHex(now) },
          })
        if (method !== 'eth_call')
          throw new Error(`Unexpected RPC method ${method}`)
        const { functionName } = decodeFunctionData({
          abi: [...abis.wallet, ...abis.lens, ...abis.market, ...abis.factory],
          data: params[0].data,
        })
        let result: Hex = toHex(0n, { size: 32 })
        if (role === 'buyer' && functionName === 'getWallet')
          result = encodeFunctionResult({
            abi: abis.lens,
            functionName,
            result: {
              wallet: deployment.factory,
              agent: signer,
              agentExpiry: expiry,
              epoch: 0n,
              balance: 0n,
              premium: 0n,
              agentPremium: 0n,
              feeds: [],
              limits: {
                epochPremiumBudget: 0n,
                agentAllowance: 0n,
                maxPremiumRateBps: 0,
                defaultCoverUnits: 0n,
              },
            },
          })
        if (role === 'underwriter' && functionName === 'getVault')
          result = encodeFunctionResult({
            abi: abis.lens,
            functionName,
            result: {
              vault: deployment.market,
              pricer: signer,
              pricerExpiry: expiry,
              salesPaused: false,
              balance: 0n,
              availableCapital: 0n,
              totalLocked: 0n,
              feeds: [],
            },
          })
        return Response.json({ id, jsonrpc: '2.0', result })
      })
    const args = { valueWeibar: '10000000000000000' }
    try {
      const result = await client.callTool({
        name: 'fund_delegate_gas',
        arguments: args,
      })
      expect(result.structuredContent).toMatchObject({
        ok: true,
        result: {
          status: 'approvalRequired',
          url: `http://127.0.0.1:3000/sign/${approvalId}`,
        },
      })
      const signed = put.mock.calls[0]?.[0]
      if (!signed) throw new Error('Missing approval')
      const request = verifyApprovalPayload({
        ...signed,
        secret,
        signer: owner,
        chainId: 296,
        nowSec: now,
      })
      expect(request.deadline).toBe(expiry)
      expect(request.calls).toEqual([
        expect.objectContaining({
          to: signer,
          data: '0x',
          value: BigInt(args.valueWeibar),
        }),
      ])
      for (const invalid of [
        { ...args, recipient: owner },
        { valueWeibar: '0' },
        { valueWeibar: '1' },
      ])
        expect(
          (
            await client.callTool({
              name: 'fund_delegate_gas',
              arguments: invalid,
            })
          ).isError,
        ).toBe(true)
      expiry = now
      expect(
        (await client.callTool({ name: 'fund_delegate_gas', arguments: args }))
          .structuredContent,
      ).toMatchObject({ ok: false, error: { code: 'delegateInactive' } })
      expect(put).toHaveBeenCalledTimes(1)
    } finally {
      relay.mockRestore()
      await client.close()
    }
  },
)

test.each(['buyer', 'underwriter'] as const)(
  'advertises the %s playbook tool effects independently of request-ID routing',
  async (role) => {
    const base = makeRuntime(role)
    const delegate = base.signer
    if (!delegate) throw new Error('Missing fixture delegate')
    const pool = new Pool()
    const client = await connect({
      ...base,
      playbook: playbookStore({
        pool,
        chainId: 296,
        market: deployment.market,
        owner,
        delegate,
        role,
      }),
      sharedWrite: (_id, _name, _input, run) => run(),
      agentIdentity: {
        status: async () => ({ status: 'unregistered' }),
        setup: vi.fn(),
      },
    })
    try {
      const tools = new Map(
        (await client.listTools()).tools.map((tool) => [tool.name, tool]),
      )
      const writes = [
        'log_decision',
        'setup_agent_identity',
        ...(role === 'buyer'
          ? ['buy_cover', 'settle_cover']
          : [
              'post_prices',
              'refresh_quotes',
              'pause_offer',
              'pause_sales',
              'settle_batch',
              'settle_position',
            ]),
      ]
      for (const name of writes)
        expect(tools.get(name)?.annotations, name).toMatchObject({
          readOnlyHint: false,
          destructiveHint: false,
        })
      for (const [name, tool] of tools)
        if (!writes.includes(name) && name !== 'retry_payout')
          expect(tool.annotations, name).toMatchObject({
            readOnlyHint: true,
            destructiveHint: false,
          })
      expect(tools.get('log_decision')?.annotations?.idempotentHint).toBe(false)
      const journaled = role === 'buyer' ? 'settle_cover' : 'post_prices'
      expect(tools.get(journaled)?.inputSchema.required).toContain('requestId')
      expect(tools.get('log_decision')?.inputSchema.required).not.toContain(
        'requestId',
      )
    } finally {
      await client.close()
      await pool.end()
    }
  },
)

test('only exposes identity bootstrap on shared connections', async () => {
  const runtime = makeRuntime('buyer')
  const testnet: Runtime = {
    ...runtime,
    sharedWrite: (_requestId, _name, _input, run) => run(),
    agentIdentity: {
      status: async () => ({ status: 'unregistered' }),
      setup: vi.fn(),
    },
  }
  const local = {
    ...testnet,
    sdk: createVane({ network: 'local', deployment }),
  }
  expect(await listTools(local)).toContain('setup_agent_identity')
  expect(await listTools(runtime)).not.toContain('setup_agent_identity')
  expect(await listTools(testnet)).toContain('setup_agent_identity')

  const client = await connect(testnet)
  try {
    const result = await client.callTool({
      name: 'get_connection',
      arguments: {},
    })
    expect(result.structuredContent).toMatchObject({
      ok: true,
      result: { identity: { status: 'unregistered' } },
    })
    expect(testnet.agentIdentity?.setup).not.toHaveBeenCalled()
  } finally {
    await client.close()
  }
})

test('returns encoded on-chain values as decimal strings through the MCP client', async () => {
  const runtime = makeRuntime('readonly')
  const response = encodeFunctionResult({
    abi: abis.lens,
    functionName: 'getEpoch',
    result: {
      epoch: 7n,
      phase: 1,
      saleStart: 1000n,
      coverStart: 1100n,
      coverEnd: 2000n,
    },
  })
  const relay = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () =>
      Response.json({ jsonrpc: '2.0', id: 0, result: response }),
    )
  const client = await connect(runtime)

  try {
    const result = await client.callTool({ name: 'get_epoch', arguments: {} })

    expect(result.structuredContent).toMatchObject({
      chainId: 296,
      ok: true,
      result: { epoch: '7', coverStart: '1100' },
    })
  } finally {
    await client.close()
    relay.mockRestore()
  }
})

test.each([
  [800_000n, 3_500_000n],
  [3_000_001n, 3_600_002n],
])(
  'signs a Testnet wallet setup approval using estimate %s and gas %s',
  async (estimate, expectedGas) => {
    const publisher = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (_url, options) => {
        if (options?.method === 'PUT')
          return Response.json({ approvalId }, { status: 201 })
        const rpc = JSON.parse(String(options?.body))
        if (rpc.method === 'eth_estimateGas') {
          expect(rpc.params[0]).toMatchObject({
            from: owner,
            to: deployment.factory,
            value: '0x0',
          })
          expect(rpc.params[0].data).toMatch(/^0x[0-9a-f]+$/)
          return Response.json({
            id: rpc.id,
            jsonrpc: '2.0',
            result: toHex(estimate),
          })
        }
        const { id } = z
          .object({ id: z.number(), method: z.literal('eth_getBlockByNumber') })
          .parse(JSON.parse(String(options?.body)))
        return Response.json({
          id,
          jsonrpc: '2.0',
          result: {
            number: '0x1',
            timestamp: toHex(Math.floor(Date.now() / 1_000)),
          },
        })
      })
    const client = await connect(makeRuntime('buyer'))
    const limits = {
      epochPremiumBudget: '300000000',
      agentAllowance: '150000000',
      maxPremiumRateBps: '2000',
      defaultCoverUnits: '20',
    }

    try {
      const result = await client.callTool({
        name: 'setup_wallet',
        arguments: { limits, expirySec: '2000000000' },
      })

      expect(result.structuredContent).toMatchObject({
        ok: true,
        result: {
          status: 'approvalRequired',
          url: `http://127.0.0.1:3000/sign/${approvalId}`,
        },
      })
      const approvalRequests = publisher.mock.calls.filter(
        ([, options]) => options?.method === 'PUT',
      )
      expect(approvalRequests).toEqual([
        [
          new URL('http://127.0.0.1:3000/api/approvals'),
          expect.objectContaining({ method: 'PUT' }),
        ],
      ])
      const { payload, signature } = z
        .object({ payload: z.string(), signature: z.string() })
        .parse(JSON.parse(String(approvalRequests[0]?.[1]?.body)))
      const parameters = {
        payload,
        signature,
        secret,
        chainId: 296,
      }
      const request = verifyApprovalPayload(parameters)

      expect(request).toMatchObject({
        chainId: 296,
        signer: owner,
        calls: [{ to: deployment.factory, value: 0n, gas: expectedGas }],
      })
      expect(verifyApprovalPayload({ ...parameters, signer: owner })).toEqual(
        request,
      )
      expect(() =>
        verifyApprovalPayload({ ...parameters, payload: `${payload}x` }),
      ).toThrow('signature')
      expect(() =>
        verifyApprovalPayload({ ...parameters, signer: deployment.lens }),
      ).toThrow('signer')
      expect(() =>
        verifyApprovalPayload({ ...parameters, nowSec: request.deadline }),
      ).toThrow('expired')
    } finally {
      await client.close()
      publisher.mockRestore()
    }
  },
)

test('proposes owner approval when agent allowance fails simulation without sending a transaction', async () => {
  const runtime = makeRuntime('buyer')
  const agent = runtime.signer
  if (!agent) throw new Error('Missing test agent')

  const wallet = '0x1000000000000000000000000000000000000006'
  const order = {
    index: deployment.lens,
    vault: deployment.market,
    epoch: '7',
    strike: '1000000',
    ceiling: '3000000',
    units: '2',
    maxPremium: '500000',
  }
  const calls: string[] = []
  const saleEnd = BigInt(Math.floor(Date.now() / 1000)) + 60n
  const response = {
    window: encodeFunctionResult({
      abi: abis.lens,
      functionName: 'getEpoch',
      result: {
        epoch: 7n,
        phase: 1,
        saleStart: saleEnd - 300n,
        coverStart: saleEnd,
        coverEnd: saleEnd + 2_592_000n,
      },
    }),
    wallet: encodeFunctionResult({
      abi: abis.lens,
      functionName: 'getWallet',
      result: {
        epoch: 7n,
        wallet,
        agent,
        agentExpiry: saleEnd,
        balance: 10_000_000n,
        premium: 2_000_000n,
        agentPremium: 2_000_000n,
        limits: {
          epochPremiumBudget: 10_000_000n,
          agentAllowance: 2_000_000n,
          maxPremiumRateBps: 2000,
          defaultCoverUnits: 20n,
        },
        feeds: [],
      },
    }),
    address: encodeFunctionResult({
      abi: abis.wallet,
      functionName: 'owner',
      result: owner,
    }),
    registeredWallet: encodeFunctionResult({
      abi: abis.factory,
      functionName: 'walletOf',
      result: wallet,
    }),
    allowance: encodeErrorResult({
      abi: abis.wallet,
      errorName: 'VaneWallet__AgentAllowanceExceeded',
    }),
  }
  const relay = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (_url, options) => {
      if (options?.method === 'PUT')
        return Response.json({ approvalId }, { status: 201 })
      const request = z
        .object({
          id: z.number(),
          method: z.string(),
          params: z.array(z.unknown()).optional(),
        })
        .parse(JSON.parse(String(options?.body)))
      const { id, method } = request
      calls.push(method)
      if (method === 'eth_chainId')
        return Response.json({ id, jsonrpc: '2.0', result: '0x128' })
      if (method === 'eth_getBlockByNumber')
        return Response.json({
          id,
          jsonrpc: '2.0',
          result: { number: '0x1', timestamp: toHex(saleEnd - 60n) },
        })
      if (method === 'eth_estimateGas') {
        const { from } = z
          .object({ from: z.string() })
          .parse(request.params?.[0])
        return Response.json({
          id,
          jsonrpc: '2.0',
          result: toHex(
            from.toLowerCase() === owner.toLowerCase() ? 3_000_001n : 800_000n,
          ),
        })
      }
      if (method !== 'eth_call')
        throw new Error(`Unexpected RPC method ${method}`)

      const { data, from } = z
        .object({
          data: z.custom<Hex>(
            (value) =>
              typeof value === 'string' && /^0x[0-9a-f]+$/i.test(value),
          ),
          from: z.string().optional(),
        })
        .parse(request.params?.[0])
      const { functionName } = decodeFunctionData({
        abi: [...abis.lens, ...abis.wallet, ...abis.market, ...abis.factory],
        data,
      })
      if (
        functionName === 'buyCover' &&
        from?.toLowerCase() === agent.toLowerCase()
      )
        return Response.json({
          id,
          jsonrpc: '2.0',
          error: {
            code: 3,
            message: 'execution reverted',
            data: response.allowance,
          },
        })

      const result =
        functionName === 'getWallet'
          ? response.wallet
          : functionName === 'getEpoch'
            ? response.window
            : functionName === 'owner'
              ? response.address
              : functionName === 'walletOf'
                ? response.registeredWallet
                : functionName === 'buyCover'
                  ? '0x'
                  : `0x${'00'.repeat(32)}`
      return Response.json({ id, jsonrpc: '2.0', result })
    })
  const client = await connect(runtime)

  try {
    const result = await client.callTool({
      name: 'buy_cover',
      arguments: {
        orders: [order],
        summary: 'Premium fits the wallet budget.',
      },
    })

    expect(result.structuredContent).toMatchObject({
      ok: true,
      result: {
        status: 'approvalRequired',
        deadlineSec: saleEnd.toString(),
        reason: { code: 'VaneWallet__AgentAllowanceExceeded' },
      },
    })
    const published = relay.mock.calls.find(
      ([, options]) => options?.method === 'PUT',
    )
    const signed = z
      .object({ payload: z.string(), signature: z.string() })
      .parse(JSON.parse(String(published?.[1]?.body)))
    expect(
      verifyApprovalPayload({ ...signed, secret, chainId: 296, signer: owner })
        .calls[0]?.gas,
    ).toBe(3_600_002n)
    expect(calls).not.toContain('eth_sendRawTransaction')
  } finally {
    await client.close()
    relay.mockRestore()
  }
})

test('rejects unknown bearer tokens and browser origins before opening an HTTP session', async () => {
  const token = 'test-only-abcdefghijklmnopqrstuvwxyz'
  const server = await startHttp(makeRuntime('readonly'), {
    host: '127.0.0.1',
    port: 0,
    token,
  })
  const binding = server.address()
  if (!binding || typeof binding === 'string')
    throw new Error('HTTP listener missing')
  const url = new URL(`http://127.0.0.1:${binding.port}/mcp`)
  const client = new Client({ name: 'test', version: '1.0.0' })

  try {
    const unauthorized = await fetch(url, { method: 'POST' })
    const originRejected = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Origin: 'https://example.com',
      },
    })
    await client.connect(
      new StreamableHTTPClientTransport(url, {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      }),
    )
    const { tools } = await client.listTools()

    expect(unauthorized.status).toBe(401)
    expect(originRejected.status).toBe(403)
    expect(tools.map(({ name }) => name)).toContain('get_epoch')
  } finally {
    await client.close()
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
    })
  }
})

function makeRuntime(role: Runtime['role']) {
  return createRuntime({
    VANE_ENV: 'testnet',
    VANE_DEPLOYMENT_FILE: 'fixture',
    deployment: { ...deployment, environment: 'testnet', chainId: 296 },
    VANE_ROLE: role,
    VANE_OWNER: owner,
    ...(role !== 'readonly' ? { VANE_AGENT_KEY: localKey } : {}),
    VANE_RPC_URL: 'https://relay.example',
    VANE_PIN_READS: 'false',
    VANE_TRANSPORT: 'stdio',
    VANE_HTTP_HOST: '127.0.0.1',
    VANE_HTTP_PORT: 8787,
    VANE_WEB_URL: 'http://127.0.0.1:3000',
    VANE_SIGN_SECRET: secret,
  })
}

async function connect(runtime: Runtime) {
  const server = createServer(runtime)
  const client = new Client({ name: 'test', version: '1.0.0' })
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  await client.connect(clientTransport)
  return client
}

async function listTools(runtime: Runtime) {
  const client = await connect(runtime)
  try {
    return (await client.listTools()).tools.map(({ name }) => name)
  } finally {
    await client.close()
  }
}
