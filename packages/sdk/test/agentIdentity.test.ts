import { Buffer } from 'node:buffer'

import { decodeFunctionData, encodeFunctionData, zeroAddress } from 'viem'
import { expect, test } from 'vitest'

import {
  type AgentIdentity,
  agentIdentityAbi,
  agentIdentityRegistry,
  createVane,
  decodeAgentIdentityUri,
  encodeAgentIdentityUri,
} from '../src/index.js'
import {
  agent,
  deployment,
  expiry,
  owner,
  sdk,
  vault,
  wallet,
} from './fixtures.js'

const buyer = {
  role: 'buyer',
  mcpUrl: 'https://vane.example/mcp',
  topicId: '0.0.4321',
  account: wallet,
  delegate: agent,
} as const satisfies AgentIdentity
const underwriter = {
  ...buyer,
  role: 'underwriter',
  account: vault,
} as const satisfies AgentIdentity

test.each([
  [buyer, 'Vane Buyer Agent', 'vaneWallet'],
  [underwriter, 'Vane Underwriter Agent', 'vaneVault'],
] as const)(
  'encodes and decodes the registration for $role',
  (identity, name, accountService) => {
    const uri = encodeAgentIdentityUri(identity)
    const [prefix, base64 = ''] = uri.split(',')
    const json = Buffer.from(base64, 'base64').toString('utf8')
    const parsed: unknown = JSON.parse(json)

    expect(prefix).toBe('data:application/json;base64')
    expect(parsed).toEqual({
      type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1',
      name,
      description: expect.any(String),
      services: [
        { name: 'MCP', endpoint: identity.mcpUrl },
        {
          name: 'HCS',
          endpoint: `https://hashscan.io/testnet/topic/${identity.topicId}`,
        },
        { name: accountService, endpoint: `eip155:296:${identity.account}` },
        { name: 'delegate', endpoint: `eip155:296:${identity.delegate}` },
      ],
    })
    expect(json).toBe(JSON.stringify(parsed))
    expect(decodeAgentIdentityUri(uri)).toEqual(identity)
  },
)

test('rejects unrecognized identity metadata and invalid registration fields', () => {
  const uri = encodeAgentIdentityUri(buyer)
  const [prefix, base64 = ''] = uri.split(',')
  const json = Buffer.from(base64, 'base64').toString('utf8')
  const noncanonical = `${prefix},${Buffer.from(json.replaceAll('eip155:296:', 'eip155:31337:')).toString('base64')}`

  expect(decodeAgentIdentityUri(noncanonical)).toBeUndefined()
  expect(
    decodeAgentIdentityUri('https://vane.example/identity'),
  ).toBeUndefined()
  expect(decodeAgentIdentityUri(`${prefix},%%%`)).toBeUndefined()
  expect(() =>
    encodeAgentIdentityUri({ ...buyer, topicId: '0.0.bad' }),
  ).toThrow('decision topic ID')
  expect(() =>
    encodeAgentIdentityUri({ ...buyer, delegate: zeroAddress }),
  ).toThrow('nonzero')
  expect(() =>
    encodeAgentIdentityUri({
      ...buyer,
      mcpUrl: 'https://user:secret@vane.example/mcp',
    }),
  ).toThrow('without credentials')
  expect(() =>
    encodeAgentIdentityUri({ ...buyer, mcpUrl: 'http://vane.example/mcp' }),
  ).toThrow('HTTPS or loopback')
})

test.each(['localhost', '127.0.0.1', '[::1]'])(
  'accepts a loopback MCP endpoint at %s on Testnet',
  (hostname) => {
    const identity = { ...buyer, mcpUrl: `http://${hostname}:8787/mcp` }

    expect(decodeAgentIdentityUri(encodeAgentIdentityUri(identity))).toEqual(
      identity,
    )
  },
)

test('builds and describes owner approvals for identity registration and refresh', async () => {
  const buyUri = encodeAgentIdentityUri(buyer)
  const underwriteUri = encodeAgentIdentityUri(underwriter)
  const register = sdk.build.registerAgentIdentity({ agentUri: buyUri })
  const update = sdk.build.updateAgentIdentity({
    agentId: 17n,
    agentUri: underwriteUri,
  })

  expect(register).toMatchObject({
    to: agentIdentityRegistry,
    chainId: 296,
    value: 0n,
  })
  expect(update).toMatchObject({
    to: agentIdentityRegistry,
    chainId: 296,
    value: 0n,
  })
  expect(
    decodeFunctionData({ abi: agentIdentityAbi, data: register.data }),
  ).toEqual({
    functionName: 'register',
    args: [buyUri],
  })
  expect(
    decodeFunctionData({ abi: agentIdentityAbi, data: update.data }),
  ).toEqual({
    functionName: 'setAgentURI',
    args: [17n, underwriteUri],
  })
  expect(await sdk.describe(register)).toEqual({
    action: 'registerAgentIdentity',
    summary: `Register an ERC-8004 identity for Vane Buyer Agent. Role buyer. Policy wallet ${wallet}. Decision topic 0.0.4321. Delegate ${agent}. MCP endpoint ${buyer.mcpUrl}.`,
  })
  expect(await sdk.describe(update)).toEqual({
    action: 'updateAgentIdentity',
    summary: `Update ERC-8004 identity #17 for Vane Underwriter Agent. Role underwriter. Underwriter vault ${vault}. Decision topic 0.0.4321. Delegate ${agent}. MCP endpoint ${buyer.mcpUrl}.`,
  })
})

test('rejects registry approvals for modified targets, selectors, calldata, value or metadata', async () => {
  const call = sdk.build.registerAgentIdentity({
    agentUri: encodeAgentIdentityUri(buyer),
  })
  const invalidCalls = [
    { ...call, to: deployment.factory },
    {
      ...call,
      data: encodeFunctionData({
        abi: agentIdentityAbi,
        functionName: 'ownerOf',
        args: [17n],
      }),
    },
    { ...call, data: `${call.data}00` as const },
    { ...call, data: '0x' as const, value: 10_000_000_000n },
    { ...call, value: 1n },
    {
      ...call,
      data: encodeFunctionData({
        abi: agentIdentityAbi,
        functionName: 'register',
        args: ['https://vane.example/identity'],
      }),
    },
  ]

  for (const invalid of invalidCalls) {
    expect(await sdk.describe(invalid)).toEqual({
      summary: null,
      reason: 'unrecognized',
    })
  }
})

test('binds registry approvals to the same chain as the identity metadata', async () => {
  const local = createVane({ network: 'local', deployment })
  const agentUri = encodeAgentIdentityUri(buyer)
  const call = sdk.build.registerAgentIdentity({ agentUri })
  const localCall = { ...call, chainId: 31337 }

  expect(() => local.build.registerAgentIdentity({ agentUri })).toThrow(
    'for this network',
  )
  expect(() =>
    local.build.updateAgentIdentity({ agentId: 17n, agentUri }),
  ).toThrow('for this network')
  const localUri = encodeAgentIdentityUri({
    ...buyer,
    chainId: 31337,
    topicId: 'local:786c599d-1bc8-4260-88a4-1f5acba9d5a5',
  })
  const localRegistration = local.build.registerAgentIdentity({
    agentUri: localUri,
  })
  expect(await local.describe(localRegistration)).toMatchObject({
    action: 'registerAgentIdentity',
  })
  expect(() => sdk.build.registerAgentIdentity({ agentUri: localUri })).toThrow(
    'for this network',
  )
  expect((await local.describe(call)).summary).toBeNull()
  expect((await sdk.describe(localCall)).summary).toBeNull()
  expect(
    (
      await sdk.describe(call, {
        version: 1,
        chainId: 31337,
        signer: owner,
        deadline: expiry,
        label: 'Register agent',
        calls: [call],
      })
    ).summary,
  ).toBeNull()
})
