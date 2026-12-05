import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'

import { test } from 'vitest'

import { readDecisionProfile } from '../src/actions/read/readDecisionProfile.js'
import { readDecisionTopic } from '../src/actions/read/readDecisionTopic.js'
import {
  type DecisionTrailEntry,
  readDecisionTrail,
} from '../src/actions/read/readDecisionTrail.js'
import {
  readVerifiedDecisionTopic,
  verifyDecisionTopic,
} from '../src/actions/read/verifyDecisionTopic.js'
import { encodeDecision } from '../src/hcs/encodeDecision.js'
import { makeMirror } from '../src/makeMirror.js'

const agent = '0.0.123'
const topicId = '0.0.456'
const key = { _type: 'ED25519', key: 'ab'.repeat(32) }
const profile = { v: 1, kind: 'profile', uaid: 'agent', role: 'buyer' } as const
const decision = {
  v: 1,
  kind: 'skip',
  uaid: 'agent',
  role: 'buyer',
  epoch: 10n ** 20n,
  summary: 'No live offers',
} as const

test('discovers the memo and checks the topic submit key against the account', async () => {
  let reads = 0
  const mirror = makeMirror('https://mirror.example', async (input) => {
    const url = new URL(input.toString())
    if (url.pathname === `/api/v1/accounts/${agent}`) {
      reads++
      assert.equal(url.searchParams.get('transactions'), 'false')
      return Response.json({
        account: agent,
        memo: `vane:decisions=${topicId}`,
        key,
      })
    }
    if (url.pathname === `/api/v1/topics/${topicId}`) {
      return Response.json({
        topic_id: topicId,
        submit_key: key,
        deleted: false,
      })
    }
    return Response.json({
      topic_id: '0.0.789',
      submit_key: { ...key, key: 'cd'.repeat(32) },
      deleted: false,
    })
  })

  assert.deepEqual(await readVerifiedDecisionTopic(mirror, { agent }), {
    status: 'verified',
    topicId,
  })
  assert.equal(reads, 1)
  assert.equal(await readDecisionTopic(mirror, { agent }), topicId)
  assert.equal(await verifyDecisionTopic(mirror, { agent, topicId }), true)
  assert.equal(
    await verifyDecisionTopic(mirror, { agent, topicId: '0.0.789' }),
    false,
  )
})

function mirrorWithMessages(messages: readonly unknown[]) {
  return makeMirror('https://mirror.example', async () =>
    Response.json({
      messages: messages.map((message, index) => ({
        topic_id: topicId,
        sequence_number: index + 1,
        consensus_timestamp: `1700000000.${String(index + 1).padStart(9, '0')}`,
        message: Buffer.from(
          message instanceof Uint8Array ? message : JSON.stringify(message),
        ).toString('base64'),
      })),
      links: { next: null },
    }),
  )
}

test('decodes a profile then decisions with bigint epochs', async () => {
  const records = await readAll([profile, encodeDecision(decision)])

  assert.deepEqual(
    records.map(({ sequence, message }) => [sequence, message]),
    [
      [1n, profile],
      [2n, decision],
    ],
  )
})

test('shows a published topic as setting up until its first message is indexed', async () => {
  let visible = false
  const mirror = makeMirror('https://mirror.example', async (input) => {
    assert.equal(
      new URL(input.toString()).pathname,
      `/api/v1/topics/${topicId}/messages/1`,
    )
    if (!visible) return new Response(null, { status: 404 })

    return Response.json({
      topic_id: topicId,
      sequence_number: 1,
      consensus_timestamp: '1700000000.000000001',
      message: Buffer.from(JSON.stringify(profile)).toString('base64'),
    })
  })

  assert.deepEqual(await readDecisionProfile(mirror, { topicId }), {
    status: 'settingUp',
  })
  visible = true
  assert.deepEqual(await readDecisionProfile(mirror, { topicId }), {
    status: 'ready',
    profile,
  })
})

test('pages successful topic creations newest first and checks the payer', async () => {
  const mirror = makeMirror('https://mirror.example', async (input) => {
    const { pathname, searchParams } = new URL(input.toString())
    assert.equal(pathname, '/api/v1/transactions')
    if (searchParams.has('timestamp')) {
      return Response.json({
        transactions: [
          {
            entity_id: '0.0.400',
            name: 'CONSENSUSCREATETOPIC',
            result: 'SUCCESS',
            transaction_id: `${agent}-1700000000-000000000`,
          },
        ],
        links: { next: null },
      })
    }
    assert.equal(searchParams.get('account.id'), agent)
    assert.equal(searchParams.get('transactiontype'), 'CONSENSUSCREATETOPIC')
    assert.equal(searchParams.get('result'), 'success')
    assert.equal(searchParams.get('order'), 'desc')
    return Response.json({
      transactions: [
        {
          entity_id: '0.0.900',
          name: 'CONSENSUSCREATETOPIC',
          result: 'SUCCESS',
          transaction_id: '0.0.3-1700000000-000000003',
        },
        {
          entity_id: topicId,
          name: 'CONSENSUSCREATETOPIC',
          result: 'SUCCESS',
          transaction_id: `${agent}-1700000000-000000002`,
        },
      ],
      links: { next: '/api/v1/transactions?timestamp=lt:1700000000.000000002' },
    })
  })

  const topics: string[] = []
  for await (const topic of mirror.createdTopics(agent)) topics.push(topic)

  assert.deepEqual(topics, [topicId, '0.0.400'])
})

test('rejects invalid message schemas, a second profile, and oversized UTF-8 messages', async () => {
  const oversized = { ...decision, summary: '🌐'.repeat(256) }
  assert.throws(() => encodeDecision(oversized), RangeError)

  for (const messages of [
    [encodeDecision(decision)],
    [profile, profile],
    [profile, { ...decision, epoch: 5 }],
    [profile, { ...oversized, epoch: decision.epoch.toString() }],
  ]) {
    await assert.rejects(readAll(messages))
  }
})

async function readAll(messages: readonly unknown[]) {
  const records: DecisionTrailEntry[] = []
  for await (const entry of readDecisionTrail(mirrorWithMessages(messages), {
    topicId,
  })) {
    records.push(entry)
  }
  return records
}
