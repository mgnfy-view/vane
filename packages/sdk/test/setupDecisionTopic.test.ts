import assert from 'node:assert/strict'

import { test } from 'vitest'

import { type AgentProfile } from '../src/constants/auditMessageSchemas.js'
import {
  type DecisionSetupClient,
  setupDecisionTopic,
} from '../src/hcs/setupDecisionTopic.js'

const profile: AgentProfile = {
  v: 1,
  kind: 'profile',
  uaid: 'agent',
  role: 'buyer',
}
const topicId = '0.0.456'
const otherTopicId = '0.0.789'

function mockLedger({
  memo: initialMemo,
  created = [],
  profileIndexed = true,
  failAfter,
}: {
  memo?: string
  created?: readonly { id: string; sequence: bigint; matchingKey: boolean }[]
  profileIndexed?: boolean
  failAfter?: 'create' | 'memo' | 'profile'
} = {}) {
  const topics = [...created]
  const executed: string[] = []
  let memo = initialMemo
  let failure = failAfter

  function afterWrite(stage: typeof failAfter) {
    if (stage === failure) {
      failure = undefined
      throw new Error('Lost connection after Hedera processed the transaction')
    }
  }

  const client: DecisionSetupClient = {
    accountId: '0.0.123',
    readConfirmedTopic: async () => memo,
    async *createdTopics() {
      for (const topic of topics) yield topic.id
    },
    async topicSequence(id) {
      const topic = topics.find(({ id: candidate }) => id === candidate)
      return topic?.matchingKey ? topic.sequence : undefined
    },
    async readProfile(id) {
      const topic = topics.find(({ id: candidate }) => id === candidate)
      return profileIndexed && topic && topic.sequence > 0n
        ? { status: 'ready', profile }
        : { status: 'settingUp' }
    },
    async createDecisionTopic() {
      const id = topics.some(({ id }) => id === topicId) ? '0.0.999' : topicId
      topics.unshift({ id, sequence: 0n, matchingKey: true })
      executed.push('create')
      afterWrite('create')
      return id
    },
    async writeDecisionTopicMemo(id) {
      memo = id
      executed.push('memo')
      afterWrite('memo')
    },
    async postProfile(id) {
      assert.equal(memo, id)
      const topic = topics.find(({ id: candidate }) => id === candidate)
      assert.ok(topic)
      executed.push('profile')
      topic.sequence += 1n
      afterWrite('profile')
      return topic.sequence
    },
  }

  return { client, executed, memo: () => memo }
}

test('adopts the newest key-matching creation and only fills in missing setup', async () => {
  const ledger = mockLedger({
    created: [
      { id: otherTopicId, sequence: 0n, matchingKey: false },
      { id: topicId, sequence: 1n, matchingKey: true },
      { id: '0.0.333', sequence: 0n, matchingKey: true },
    ],
  })

  const result = await setupDecisionTopic(ledger.client, { profile })

  assert.deepEqual(result, { topicId, reused: true, status: 'ready' })
  assert.equal(ledger.memo(), topicId)
  assert.deepEqual(ledger.executed, ['memo'])
})

test('recovers a confirmed but unregistered topic after the creation response is lost', async () => {
  const ledger = mockLedger({ failAfter: 'create' })

  await assert.rejects(
    setupDecisionTopic(ledger.client, { profile }),
    /Lost connection/,
  )
  assert.equal(ledger.memo(), undefined)

  const result = await setupDecisionTopic(ledger.client, { profile })

  assert.deepEqual(result, { topicId, reused: true, status: 'ready' })
  assert.deepEqual(ledger.executed, ['create', 'memo', 'profile'])
})

test('resumes directly at the profile when the memo update already landed', async () => {
  const ledger = mockLedger({ failAfter: 'memo' })

  await assert.rejects(
    setupDecisionTopic(ledger.client, { profile }),
    /Lost connection/,
  )
  assert.equal(ledger.memo(), topicId)

  const result = await setupDecisionTopic(ledger.client, { profile })

  assert.deepEqual(result, { topicId, reused: true, status: 'ready' })
  assert.deepEqual(ledger.executed, ['create', 'memo', 'profile'])
})

test('waits for Mirror indexing rather than reposting a confirmed initial message', async () => {
  const ledger = mockLedger({ failAfter: 'profile', profileIndexed: false })

  await assert.rejects(
    setupDecisionTopic(ledger.client, { profile }),
    /Lost connection/,
  )
  const result = await setupDecisionTopic(ledger.client, { profile })

  assert.deepEqual(result, { topicId, reused: true, status: 'settingUp' })
  assert.deepEqual(ledger.executed, ['create', 'memo', 'profile'])
})

test('concurrent callers create one topic, publish the memo before the profile, then reuse it', async () => {
  const ledger = mockLedger()

  const results = await Promise.all([
    setupDecisionTopic(ledger.client, { profile }),
    setupDecisionTopic({ ...ledger.client }, { profile }),
  ])

  assert.deepEqual(
    results.map((entry) => entry.topicId),
    [topicId, topicId],
  )
  const existing = await setupDecisionTopic(ledger.client, { profile })
  assert.deepEqual(existing, { topicId, reused: true, status: 'ready' })
  assert.deepEqual(ledger.executed, ['create', 'memo', 'profile'])
})

test('rejects a memo topic with a different submit key', async () => {
  const ledger = mockLedger({
    memo: otherTopicId,
    created: [{ id: otherTopicId, sequence: 0n, matchingKey: false }],
  })

  await assert.rejects(
    setupDecisionTopic(ledger.client, { profile }),
    /expected submit key/,
  )

  assert.deepEqual(ledger.executed, [])
})
