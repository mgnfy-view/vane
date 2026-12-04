import { expect, test } from 'vitest'

import { type IdentityTopicClient } from '@vane/sdk/hcs'

import { type IdentityTopicOperation } from '../src/shared/identityTopicOperation.js'
import {
  identityTopicStateSchema,
  runIdentityTopic,
} from '../src/shared/runIdentityTopic.js'

const attemptId = '64f87cfc-e7d0-49f6-af6d-3447e325b85c'
const topicId = '0.0.465'
const profile = {
  v: 1,
  kind: 'profile',
  uaid: 'eip155:296:registry:7',
  role: 'buyer',
  agentId: '7',
} as const
const prepare = { attemptId, action: 'prepare' } as const
const postProfile = { attemptId, action: 'profile', profile } as const
const memo = { attemptId, action: 'memo' } as const

test('recovers lost receipts without duplicating topics, profiles, or memo updates', async () => {
  let nativeSequence = 0n
  let accountMemo = 'Operator notes\nBilling contact'
  let canReadProfile = false
  const submissions: string[] = []
  const session = fixture({
    get accountMemo() {
      return accountMemo
    },
    topicSequence: async () => nativeSequence,
    readProfile: async () =>
      canReadProfile ? { status: 'ready', profile } : { status: 'settingUp' },
    async confirm(id, transaction) {
      submissions.push(`${transaction.action}:${id}`)
      expect(session.state()[transaction.action]?.transactionId).toBe(id)
      switch (transaction.action) {
        case 'prepare':
          return submissions.length === 1
            ? { status: 'pending' }
            : { status: 'confirmed', topicId }
        case 'profile':
          expect(transaction.topicId).toBe(topicId)
          nativeSequence = 1n
          return { status: 'pending' }
        case 'memo':
          expect(session.state().profile?.ready).toBe(true)
          accountMemo = transaction.memo
          return { status: 'pending' }
      }
    },
  })

  await expect(session.run(prepare)).rejects.toMatchObject({
    code: 'identityTopicPending',
  })
  await expect(session.run(prepare)).resolves.toEqual({ topicId })
  expect(session.state().profile).toBeUndefined()
  expect(session.state().memo).toBeUndefined()
  await expect(session.run(memo)).rejects.toMatchObject({
    code: 'identityTopicOrder',
  })
  await expect(session.run(postProfile)).rejects.toMatchObject({
    code: 'identityTopicPending',
  })
  await expect(session.run(postProfile)).rejects.toMatchObject({
    code: 'identityTopicPending',
  })
  canReadProfile = true
  await expect(session.run(postProfile)).resolves.toEqual({ topicId })
  await expect(session.run(memo)).rejects.toMatchObject({
    code: 'identityTopicPending',
  })
  await expect(session.run(memo)).resolves.toEqual({ topicId })

  expect(submissions).toEqual([
    'prepare:tx-1',
    'prepare:tx-1',
    'profile:tx-2',
    'memo:tx-3',
  ])
  expect(accountMemo).toBe(
    `vane:decisions=${topicId}\nOperator notes\nBilling contact`,
  )
  expect(session.state()).toMatchObject({
    prepare: { topicId, transactionId: 'tx-1' },
    profile: { ready: true, transactionId: 'tx-2' },
    memo: { ready: true, transactionId: 'tx-3' },
  })
})

test('changes a transaction ID only after the original is inactive', async () => {
  const submissions: string[] = []
  const session = fixture({
    accountMemo: '',
    async confirm(id) {
      submissions.push(id)
      if (submissions.length === 1) return { status: 'pending' }
      if (submissions.length === 2) return { status: 'inactive' }
      return { status: 'confirmed', topicId }
    },
  })

  await expect(session.run(prepare)).rejects.toMatchObject({
    code: 'identityTopicPending',
  })
  await expect(session.run(prepare)).rejects.toMatchObject({
    code: 'identityTopicPending',
  })
  await expect(session.run(prepare)).resolves.toEqual({ topicId })

  expect(submissions).toEqual(['tx-1', 'tx-1', 'tx-2'])
})

test('requires a linked profile before replacing a previously published memo pointer', async () => {
  const previousPointer = '0.0.454'
  const session = fixture(
    {
      accountMemo: `vane:decisions=${previousPointer}\nOperator notes`,
      async confirm(_id, transaction) {
        if (transaction.action === 'prepare')
          return { status: 'confirmed', topicId }
        if (transaction.action === 'profile')
          return { status: 'confirmed', sequence: 1n }
        expect(transaction.memo).toBe(
          `vane:decisions=${topicId}\nOperator notes`,
        )
        return { status: 'confirmed' }
      },
    },
    { previousPointer },
  )

  await session.run(prepare)
  await expect(session.run(postProfile)).rejects.toMatchObject({
    code: 'identityTopicConflict',
  })
  await session.run({
    ...postProfile,
    profile: {
      ...profile,
      previousTopic: '0.0.464',
      previousTopicClosedAt: '1800000000',
    },
  })
  await expect(session.run(memo)).resolves.toEqual({ topicId })
})

function fixture(
  native: Partial<IdentityTopicClient>,
  initial: ReturnType<typeof identityTopicStateSchema.parse> = {},
) {
  let stored = JSON.stringify(initial)
  let ids = 0
  const state = () => identityTopicStateSchema.parse(JSON.parse(stored))
  const client: IdentityTopicClient = {
    accountMemo: '',
    transactionId: () => `tx-${++ids}`,
    topicSequence: async () => 0n,
    readProfile: async () => ({ status: 'settingUp' }),
    async confirm() {
      throw new Error('Unexpected native transaction')
    },
    close: () => {},
  }
  return {
    state,
    run(operation: IdentityTopicOperation) {
      return runIdentityTopic({
        state: state(),
        operation,
        open: async () => ({ ...client, ...native }),
        save: async (next) => {
          stored = JSON.stringify(next)
        },
      })
    },
  }
}
