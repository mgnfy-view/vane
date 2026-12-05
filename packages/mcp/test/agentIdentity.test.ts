import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  type Hash,
  parseAbiParameters,
} from 'viem'
import { expect, test, vi } from 'vitest'

import {
  agentIdentityAbi,
  agentIdentityRegistry,
  type Call,
  createVane,
  decodeAgentIdentityUri,
  type Vane,
} from '@vane/sdk'

import { type IdentityState } from '../src/shared/agentIdentityStore.js'
import { createAgentIdentity } from '../src/shared/createAgentIdentity.js'

const deployment = {
  market: '0x1000000000000000000000000000000000000001',
  factory: '0x1000000000000000000000000000000000000002',
  lens: '0x1000000000000000000000000000000000000003',
  usdc: '0x1000000000000000000000000000000000000004',
} as const
const owner = '0x1000000000000000000000000000000000000005'
const account = '0x1000000000000000000000000000000000000006'
const firstSigner = '0x1000000000000000000000000000000000000007'
const secondSigner = '0x1000000000000000000000000000000000000008'
const mintHash: Hash = `0x${'77'.repeat(32)}`
const updateHash: Hash = `0x${'88'.repeat(32)}`

test.each(['buyer', 'underwriter'] as const)(
  'bootstraps a %s once and recovers the mint through registry events',
  async (role) => {
    const session = fixture(role)
    const bootstrap = session.connection()
    expect(await bootstrap.status()).toEqual({ status: 'unregistered' })
    expect(session.identityTopic).not.toHaveBeenCalled()

    expect(await bootstrap.setup()).toMatchObject({
      status: 'approvalRequired',
    })
    expect(await bootstrap.setup()).toMatchObject({
      status: 'approvalRequired',
    })
    expect(session.actions()).toEqual(['prepare'])
    const register = session.approval()
    expect(register.functionName).toBe('register')
    expect(decodeAgentIdentityUri(register.agentUri)).toMatchObject({
      role,
      account,
      topicId: '0.0.100',
      delegate: firstSigner,
    })

    session.confirm(mintHash)
    expect(await bootstrap.setup()).toMatchObject({
      status: 'ready',
      agentId: '7',
      topicId: '0.0.100',
    })
    expect(session.actions()).toEqual(['prepare', 'profile', 'memo'])
    expect(session.identityTopic.mock.calls[1]?.[0]).toMatchObject({
      profile: { agentId: '7', role },
    })
    expect(await session.connection().setup()).toMatchObject({
      status: 'ready',
      transactionHash: mintHash,
    })
    expect(session.approve).toHaveBeenCalledTimes(2)
  },
)

test('retries profile publication after mint without preparing another topic or owner approval', async () => {
  const session = fixture('buyer')
  await session.connection().setup()
  session.confirm(mintHash)
  session.breakProfile()

  await expect(session.connection().setup(mintHash)).rejects.toThrow(
    'HCS timeout',
  )
  expect(session.state().pending?.confirmation?.agentId).toBe('7')
  expect(await session.connection().setup()).toMatchObject({ status: 'ready' })
  expect(session.actions()).toEqual(['prepare', 'profile', 'profile', 'memo'])
  expect(session.approve).toHaveBeenCalledOnce()
})

test('recovers a replacement transaction from the registry when the original hash is missing', async () => {
  const session = fixture('buyer')
  await session.connection().setup()
  session.confirm(updateHash)
  expect(await session.connection().setup(mintHash)).toMatchObject({
    status: 'ready',
    transactionHash: updateHash,
  })
  expect(session.approve).toHaveBeenCalledOnce()
})

test('prepares a linked replacement topic before requesting an update to the existing NFT', async () => {
  const session = fixture('underwriter')
  await session.connection().setup()
  session.confirm(mintHash)
  await session.connection().setup(mintHash)
  session.rotate()

  expect(await session.connection().setup()).toMatchObject({
    status: 'approvalRequired',
  })
  expect(session.actions()).toEqual([
    'prepare',
    'profile',
    'memo',
    'prepare',
    'profile',
    'memo',
  ])
  expect(session.identityTopic.mock.calls[4]?.[0]).toMatchObject({
    profile: {
      agentId: '7',
      previousTopic: '0.0.100',
      previousTopicClosedAt: '1000',
    },
  })
  const update = session.approval()
  expect(update).toMatchObject({ functionName: 'setAgentURI', agentId: 7n })
  expect(decodeAgentIdentityUri(update.agentUri)).toMatchObject({
    delegate: secondSigner,
    topicId: '0.0.101',
  })

  session.confirm(updateHash)
  expect(await session.connection().setup(updateHash)).toMatchObject({
    status: 'ready',
    agentId: '7',
    topicId: '0.0.101',
  })
  expect(session.actions()).toHaveLength(6)
})

test('rejects a foreign approval receipt and writes no HCS profile', async () => {
  const session = fixture('buyer')
  await session.connection().setup()
  session.confirm(mintHash, deployment.market)

  await expect(session.connection().setup(mintHash)).rejects.toMatchObject({
    code: 'identityApprovalMismatch',
  })
  expect(session.actions()).toEqual(['prepare'])
  expect(session.state().pending?.confirmation).toBeUndefined()
})

test('refuses registry bootstrap without an authorized signer', async () => {
  const session = fixture('buyer')
  session.expire()
  await expect(session.connection().setup()).rejects.toMatchObject({
    code: 'identityDelegateInactive',
  })
  expect(session.identityTopic).not.toHaveBeenCalled()
})

test('refuses local identity setup when the fork is missing the registry', async () => {
  const session = fixture('buyer')
  await expect(session.connection('local').setup()).rejects.toMatchObject({
    code: 'identityRegistryMissing',
  })
  expect(session.approve).not.toHaveBeenCalled()
  expect(session.identityTopic).not.toHaveBeenCalled()
  expect(session.state()).toEqual({})
})

function fixture(role: 'buyer' | 'underwriter') {
  let state: IdentityState = {}
  let delegate = firstSigner as typeof firstSigner | typeof secondSigner
  let expiry = 2000n
  let call: Call | undefined
  let transaction:
    | {
        hash: Hash
        from: `0x${string}`
        to: `0x${string}`
        input: `0x${string}`
        value: bigint
      }
    | undefined
  let uri = ''
  let updated = false
  let shouldFailProfile = false
  const topicFor = () => (delegate === firstSigner ? '0.0.100' : '0.0.101')
  const identityTopic = vi.fn(async (operation: { action: string }) => {
    if (operation.action === 'profile' && shouldFailProfile) {
      shouldFailProfile = false
      throw new Error('HCS timeout')
    }
    return { topicId: topicFor() }
  })
  const approve = vi.fn(
    async (label: string, calls: readonly Call[], deadlineSec: bigint) => {
      call = calls[0]
      return {
        status: 'approvalRequired' as const,
        label,
        deadlineSec,
        summaries: [],
        url: 'https://web.example/sign',
      }
    },
  )

  function approval() {
    if (!call) throw new Error('No approval issued')
    const data = decodeFunctionData({ abi: agentIdentityAbi, data: call.data })
    if (data.functionName === 'register')
      return { functionName: data.functionName, agentUri: data.args[0] }
    if (data.functionName === 'setAgentURI')
      return {
        functionName: data.functionName,
        agentId: data.args[0],
        agentUri: data.args[1],
      }
    throw new Error('Unexpected registry call')
  }

  const publicClient = {
    getCode: async () => '0x',
    getBlock: async () => ({ number: 100n, timestamp: 1000n }),
    readContract: async ({ functionName }: { functionName: string }) =>
      functionName === 'ownerOf' ? owner : uri,
    getLogs: async () =>
      transaction
        ? [
            {
              transactionHash: transaction.hash,
              args: { agentURI: uri, newURI: uri },
            },
          ]
        : [],
    getTransaction: async ({ hash }: { hash: Hash }) =>
      transaction?.hash === hash ? transaction : undefined,
    getTransactionReceipt: async () => ({
      status: 'success',
      blockNumber: 100n,
      logs: [
        {
          address: agentIdentityRegistry,
          data: encodeAbiParameters(parseAbiParameters('string'), [uri]),
          topics: updated
            ? encodeEventTopics({
                abi: agentIdentityAbi,
                eventName: 'URIUpdated',
                args: { agentId: 7n, updatedBy: owner },
              })
            : encodeEventTopics({
                abi: agentIdentityAbi,
                eventName: 'Registered',
                args: { agentId: 7n, owner },
              }),
        },
      ],
    }),
  }

  return {
    identityTopic,
    approve,
    approval,
    actions: () =>
      identityTopic.mock.calls.map(([operation]) => operation.action),
    state: () => state,
    expire: () => {
      expiry = 1000n
    },
    rotate: () => {
      delegate = secondSigner
    },
    breakProfile: () => {
      shouldFailProfile = true
    },
    confirm(hash: Hash, from: `0x${string}` = owner) {
      if (!call) throw new Error('No approval issued')
      const approved = approval()
      uri = approved.agentUri
      updated = approved.functionName === 'setAgentURI'
      transaction = {
        hash,
        from,
        to: call.to,
        input: call.data,
        value: call.value,
      }
    },
    connection(network: 'local' | 'testnet' = 'testnet') {
      const sdk = createVane({ network, deployment })
      return createAgentIdentity({
        owner,
        role,
        approve,
        mcpUrl: 'http://127.0.0.1:8791/mcp',
        sdk: {
          ...sdk,
          client: {
            ...sdk.client,
            publicClient: {
              ...publicClient,
              getChainId: async () => sdk.client.chain.id,
            },
          },
        } as unknown as Vane,
        delegate: { address: delegate, identityTopic, sign: vi.fn() },
        readManagedAccount: async () => ({
          address: account,
          delegate,
          expiry,
        }),
        store: {
          read: async () => state,
          run: (action) =>
            action(state, async (next) => {
              state = next
            }),
        },
      })
    },
  }
}
