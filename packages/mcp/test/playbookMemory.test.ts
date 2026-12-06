import { custom, encodeFunctionResult, toHex } from 'viem'
import { expect, test, vi } from 'vitest'

import { abis, agentIdentityRegistry, createVane, VaneError } from '@vane/sdk'
import {
  type AgentProfile,
  type Decision,
  decisionTopicMemo,
  encodeAuditMessage,
} from '@vane/sdk/hcs'

import { type Runtime } from '../src/createRuntime.js'
import { readPlaybookMemory } from '../src/playbooks/memory.js'
import { recordAudit } from '../src/recordAudit.js'
import { hcsTrail } from '../src/shared/hcsTrail.js'
import { executeAuditedTrade, reconcileTrade } from '../src/tradeAudit.js'

const market = '0x1000000000000000000000000000000000000001'
const factory = '0x1000000000000000000000000000000000000002'
const lens = '0x1000000000000000000000000000000000000003'
const usdc = '0x1000000000000000000000000000000000000004'
const feed = '0x1000000000000000000000000000000000000005'
const signer = '0x1000000000000000000000000000000000000006'
const topicId = '0.0.1000'
const identity = {
  v: 1,
  uaid: `eip155:296:${agentIdentityRegistry}:15`,
  role: 'buyer',
} as const
const reviewed = [2n, 3n, 4n, 5n].map(
  (epoch): Decision => ({
    ...identity,
    kind: 'review',
    epoch,
    summary: `Epoch ${epoch} reviewed.`,
  }),
)

test('reads settings from the verified topic and expires guidance on the chain clock', async () => {
  const { runtime, setTime } = fixture(true)
  const memory = await readPlaybookMemory(runtime)
  expect(memory.auditStatus).toBe('ready')
  expect(memory.guidance).toEqual({
    ownerGuidance: 'Use the revised budget.',
    expirySec: 700n,
  })
  expect(memory.reviewLessons.map(({ epoch }) => epoch)).toEqual([5n, 4n, 3n])
  expect(memory.usageProfiles).toEqual([{ feed, expectedUsageUnits: 12n }])

  setTime(700n)
  expect((await readPlaybookMemory(runtime)).guidance).toBeUndefined()
})

test('routes verified audit records through the delegate signer and isolates publication failure', async () => {
  const { runtime, publish } = fixture(true)
  const decision = {
    kind: 'skip',
    epoch: 7n,
    summary: 'The available terms exceed limits.',
  } as const
  expect(await recordAudit(runtime, decision)).toMatchObject({
    status: 'recorded',
    topicId,
    sequence: 10n,
  })
  expect(publish).toHaveBeenCalledWith(topicId, { ...identity, ...decision })
  publish.mockRejectedValueOnce(new Error('Mirror Node or signer unavailable'))
  expect(await recordAudit(runtime, decision)).toEqual({
    status: 'unconfirmed',
  })

  const unverified = fixture(false)
  expect(await recordAudit(unverified.runtime, decision)).toEqual({
    status: 'setupRequired',
  })
  expect(unverified.publish).not.toHaveBeenCalled()
  expect((await readPlaybookMemory(unverified.runtime)).auditStatus).toBe(
    'setupRequired',
  )
})

test.each(['buy', 'reprice'] as const)(
  'links a rejected follow-up to the pre-trade decision when %s fails',
  async (kind) => {
    const { runtime, publish } = fixture(true)
    const decision = { kind, epoch: 7n, summary: 'Selected terms.' }
    const error = new Error('INSUFFICIENT_PAYER_BALANCE')
    await expect(
      executeAuditedTrade(runtime, decision, async () => {
        expect(publish).toHaveBeenCalledWith(topicId, {
          ...identity,
          ...decision,
        })
        throw error
      }),
    ).rejects.toBe(error)
    expect(publish).toHaveBeenCalledTimes(2)
    expect(publish).toHaveBeenLastCalledWith(
      topicId,
      expect.objectContaining({
        kind: 'rejected',
        errorCode: 'INSUFFICIENT_PAYER_BALANCE',
        ref: '10',
      }),
    )
  },
)

test('reconciles a failed request against its original decision sequence', async () => {
  const { runtime, publish, messages } = fixture(true)
  const requestId = 'same-quote'
  const decision = {
    kind: 'buy',
    epoch: 7n,
    summary: 'Ten units.',
    requestId,
  } as const
  const hash = `0x${'12'.repeat(32)}` as const
  const pending = new VaneError('Waiting for receipt.', {
    code: 'confirmationPending',
    data: { hash },
  })
  await expect(
    executeAuditedTrade(runtime, decision, async () => {
      throw pending
    }),
  ).rejects.toBe(pending)
  expect(publish).toHaveBeenCalledTimes(1)
  const original = publish.mock.calls[0]?.[1]
  expect(original?.decisionKey).toMatch(/^[0-9a-f]{64}$/)
  if (!original) throw new Error('Expected original decision')
  messages.push({
    sequence_number: 10n,
    consensus_timestamp: '699.1',
    topic_id: topicId,
    message: Buffer.from(encodeAuditMessage(original)).toString('base64'),
  })
  publish.mockClear()
  await reconcileTrade(runtime, 'buy', requestId, hash, false)
  expect(publish).toHaveBeenCalledTimes(1)
  expect(publish).toHaveBeenCalledWith(
    topicId,
    expect.objectContaining({
      kind: 'rejected',
      errorCode: 'transactionReverted',
      ref: '10',
    }),
  )
})

function fixture(verified: boolean) {
  let nowSec = 699n
  const raw = createVane({
    network: 'testnet',
    deployment: { market, factory, lens, usdc },
    transport: custom({
      async request({ method }) {
        if (method === 'eth_getBlockByNumber')
          return { number: '0x5', timestamp: toHex(nowSec) }
        if (method === 'eth_call')
          return encodeFunctionResult({
            abi: abis.lens,
            functionName: 'getEpoch',
            result: {
              epoch: 7n,
              coverStart: 750n,
              saleStart: 650n,
              coverEnd: 850n,
              phase: 1,
            },
          })
        throw new Error(`Unexpected RPC method ${method}`)
      },
    }),
  })
  const { mirror } = raw
  if (!mirror) throw new Error('Expected the Testnet Mirror Node client.')
  vi.spyOn(raw.read, 'feeds').mockResolvedValue([
    {
      feed,
      currentPrice: 1_000_000n,
      observationCount: 1n,
      provider: 'Untrusted',
      modelId: 'Untrusted',
    },
  ])
  const records: (AgentProfile | Decision)[] = [
    { ...identity, kind: 'profile', agentId: '15' },
    {
      ...identity,
      kind: 'guidance',
      epoch: 6n,
      summary: 'Older guidance',
      data: { expirySec: '1000' },
    },
    ...reviewed,
    {
      ...identity,
      kind: 'guidance',
      epoch: 7n,
      summary: 'Use the revised budget.',
      data: { expirySec: '700' },
    },
    {
      ...identity,
      kind: 'usage',
      epoch: 7n,
      summary: 'Usage profile.',
      data: { feed, expectedUsageUnits: '12' },
    },
  ]
  const messages = records.map((record, index) => ({
    sequence_number: BigInt(index + 1),
    consensus_timestamp: `600.${index}`,
    topic_id: topicId,
    message: Buffer.from(encodeAuditMessage(record)).toString('base64'),
  }))
  const key = { _type: 'ECDSA_SECP256K1', key: '1234' } as const
  const sdk = {
    ...raw,
    mirror: {
      ...mirror,
      accountInfo: async () => ({
        account: '0.0.2000',
        memo: decisionTopicMemo(topicId),
        key,
      }),
      topicInfo: async () => ({
        topic_id: topicId,
        submit_key: verified ? key : null,
        deleted: false,
      }),
      topicMessage: async () => messages[0],
      async *topicMessages() {
        yield* [...messages].reverse()
      },
    },
  }
  const publish = vi.fn(async (_topic: string, _message: Decision) => ({
    transactionId: '0.0.2000@600.123',
    sequence: 10n,
  }))
  const runtime: Runtime = {
    sdk,
    signer,
    owner: undefined,
    role: 'buyer',
    approval: undefined,
    audit: undefined,
    decisionTrail: hcsTrail(sdk.mirror, publish),
    write: (action) => action(),
    agentIdentity: {
      status: async () => ({
        status: 'ready',
        registry: agentIdentityRegistry,
        agentId: '15',
        topicId,
        delegate: signer,
      }),
      setup: vi.fn(),
    },
  }
  return {
    runtime,
    publish,
    messages,
    setTime: (value: bigint) => {
      nowSec = value
    },
  }
}
