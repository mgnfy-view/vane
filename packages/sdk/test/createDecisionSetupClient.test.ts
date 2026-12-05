import assert from 'node:assert/strict'

import {
  AccountId,
  AccountUpdateTransaction,
  Client,
  PrivateKey,
  PublicKey,
  TopicCreateTransaction,
  TopicMessageSubmitTransaction,
  type TransactionResponse,
} from '@hiero-ledger/sdk'
import { test, vi } from 'vitest'

import { createDecisionSetupClient } from '../src/hcs/createDecisionSetupClient.js'
import { decodeAuditMessage } from '../src/utils/decodeAuditMessage.js'
import { encodeAuditMessage } from '../src/utils/encodeAuditMessage.js'

test('submits topic creation, the agent memo, and then the profile on the same account', async () => {
  const account = AccountId.fromString('0.0.123')
  const key = PrivateKey.generateECDSA()
  const native = Client.forTestnet().setOperator(account, key)
  const client = createDecisionSetupClient(native, account, key)
  const topicId = '0.0.456'
  const profile = {
    v: 1,
    kind: 'profile',
    uaid: 'buyer-1',
    role: 'buyer',
  } as const
  const stages: string[] = []

  // Stub the native network boundary with only the receipt fields this flow reads.
  function receipt(fields: object): TransactionResponse {
    return { getReceipt: async () => fields } as unknown as TransactionResponse
  }

  vi.spyOn(TopicCreateTransaction.prototype, 'execute').mockImplementation(
    async function (this: TopicCreateTransaction) {
      stages.push('create')
      assert.equal(
        this.transactionId?.accountId?.toString(),
        account.toString(),
      )
      assert.ok(this.submitKey instanceof PublicKey)
      assert.equal(this.submitKey.toStringDer(), key.publicKey.toStringDer())
      return receipt({ topicId })
    },
  )
  vi.spyOn(AccountUpdateTransaction.prototype, 'execute').mockImplementation(
    async function (this: AccountUpdateTransaction) {
      stages.push('memo')
      assert.equal(
        this.transactionId?.accountId?.toString(),
        account.toString(),
      )
      assert.equal(this.accountId?.toString(), account.toString())
      assert.equal(this.accountMemo, `vane:decisions=${topicId}`)
      return receipt({})
    },
  )
  vi.spyOn(
    TopicMessageSubmitTransaction.prototype,
    'execute',
  ).mockImplementation(async function (this: TopicMessageSubmitTransaction) {
    stages.push('profile')
    assert.equal(this.transactionId?.accountId?.toString(), account.toString())
    assert.equal(this.topicId?.toString(), topicId)
    assert.ok(this.message)
    assert.deepEqual(decodeAuditMessage(this.message, 1n), profile)
    return receipt({ topicSequenceNumber: { toBigInt: () => 1n } })
  })

  try {
    const created = await client.createDecisionTopic()
    await client.writeDecisionTopicMemo(created)
    const sequence = await client.postProfile(
      created,
      encodeAuditMessage(profile),
    )

    assert.equal(sequence, 1n)
    assert.deepEqual(stages, ['create', 'memo', 'profile'])
  } finally {
    vi.restoreAllMocks()
    native.close()
  }
})
