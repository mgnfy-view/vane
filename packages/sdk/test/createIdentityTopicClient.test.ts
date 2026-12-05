import {
  AccountId,
  type AccountInfo,
  AccountInfoQuery,
  PrivateKey,
  PublicKey,
  Status,
  TopicCreateTransaction,
  TopicId,
  type TransactionReceipt,
  TransactionReceiptQuery,
} from '@hiero-ledger/sdk'
import { getAddress } from 'viem'
import { afterEach, expect, test, vi } from 'vitest'

import { agentProfileSchema } from '../src/constants/auditMessageSchemas.js'
import { createIdentityTopicClient } from '../src/hcs/createIdentityTopicClient.js'
import { decodeAuditMessage } from '../src/utils/decodeAuditMessage.js'
import { encodeAuditMessage } from '../src/utils/encodeAuditMessage.js'

const accountId = '0.0.123'
const topicId = '0.0.456'
const expiredId = `${accountId}@1790000000.000000001`
const expiredMirrorId = `${accountId}-1790000000-000000001`
const agentKey = PrivateKey.generateECDSA()
const address = getAddress(`0x${agentKey.publicKey.toEvmAddress()}`)

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test('resolves the alias and recovers a restricted topic using the reserved transaction ID', async () => {
  mockMirror()
  mockAccountInfo(agentKey)
  const submissions: TopicCreateTransaction[] = []
  const submit = vi.spyOn(TopicCreateTransaction.prototype, 'execute')
  submit.mockImplementation(async function (this: TopicCreateTransaction) {
    submissions.push(this)
    throw new Error('Lost response')
  })
  vi.spyOn(TransactionReceiptQuery.prototype, 'execute').mockImplementation(
    async function (this: TransactionReceiptQuery) {
      expect(this.transactionId?.toString()).toBe(id)
      // The receipt query is stubbed with the fields read by the native adapter.
      return {
        status: Status.Success,
        topicId: TopicId.fromString(topicId),
      } as TransactionReceipt
    },
  )

  const client = await createIdentityTopicClient(address, agentKey, 'prepare')
  const id = client.transactionId()
  try {
    await expect(client.confirm(id, { action: 'prepare' })).resolves.toEqual({
      status: 'confirmed',
      topicId,
    })
    expect(submit).toHaveBeenCalledOnce()
    const [transaction] = submissions
    expect(transaction?.transactionId?.accountId?.toString()).toBe(accountId)
    expect(transaction?.transactionId?.toString()).toBe(id)
    expect(transaction?.submitKey).toBeInstanceOf(PublicKey)
    expect(transaction?.submitKey?.toString()).toBe(
      agentKey.publicKey.toString(),
    )
    expect(transaction?.adminKey).toBeNull()
  } finally {
    client.close()
  }
})

test('rejects a resolved native account whose key differs from the delegate', async () => {
  mockMirror()
  mockAccountInfo(PrivateKey.generateECDSA())

  await expect(
    createIdentityTopicClient(address, agentKey, 'prepare'),
  ).rejects.toMatchObject({ code: 'invalidAgentKey' })
})

test('asks the owner to fund an alias that has no indexed native account', async () => {
  vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }))
  const query = vi.spyOn(AccountInfoQuery.prototype, 'execute')
  await expect(
    createIdentityTopicClient(address, agentKey, 'prepare'),
  ).rejects.toMatchObject({ code: 'identityDelegateUnfunded' })
  expect(query).not.toHaveBeenCalled()
})

test('requires a hollow account mirror record to match the derived alias', async () => {
  mockMirror(undefined, true, '0x1000000000000000000000000000000000000001')
  mockAccountInfo(PrivateKey.generateECDSA())

  await expect(
    createIdentityTopicClient(address, agentKey, 'prepare'),
  ).rejects.toMatchObject({ code: 'invalidAgentKey' })
})

test('uses the journaled topic creation to complete a funded hollow delegate and verifies its resulting key', async () => {
  mockMirror(undefined, true)
  const account = mockAccountInfo(agentKey)
  account.mockRejectedValueOnce(
    new Error('Hollow account cannot pay for the query'),
  )
  const submissions: TopicCreateTransaction[] = []
  vi.spyOn(TopicCreateTransaction.prototype, 'execute').mockImplementation(
    async function (this: TopicCreateTransaction) {
      submissions.push(this)
      throw new Error('Lost response')
    },
  )
  vi.spyOn(TransactionReceiptQuery.prototype, 'execute').mockResolvedValue({
    status: Status.Success,
    topicId: TopicId.fromString(topicId),
  } as TransactionReceipt)

  const client = await createIdentityTopicClient(address, agentKey, 'prepare')
  const id = client.transactionId()
  try {
    await expect(client.confirm(id, { action: 'prepare' })).resolves.toEqual({
      status: 'confirmed',
      topicId,
    })
    const signaturePairs = submissions[0]
      ?.getSignatures()
      .getFlatSignatureList()
    expect(signaturePairs?.length).toBeGreaterThan(0)
    // The signature map is decoded from the actual protobuf key prefixes.
    for (const pairs of signaturePairs ?? [])
      expect(pairs.get(agentKey.publicKey)).toHaveLength(64)
    expect(account).toHaveBeenCalledTimes(2)
  } finally {
    client.close()
  }
})

test('reconciles an expired ID only after the mirror can resolve the outcome', async () => {
  let nextRecord: 'lagging' | 'confirmed' | 'inactive' = 'lagging'
  vi.spyOn(Date, 'now').mockReturnValue(1_791_000_000_000)
  mockMirror((url) => {
    if (url.pathname === '/api/v1/transactions') {
      expect(url.searchParams.get('timestamp')).toBe('gt:1790000120.000000001')
      return Response.json({
        transactions:
          nextRecord === 'lagging'
            ? []
            : [createRecord(`${accountId}-1790000600-000000001`)],
      })
    }
    expect(url.pathname).toBe(`/api/v1/transactions/${expiredMirrorId}`)
    return nextRecord === 'confirmed'
      ? Response.json({ transactions: [createRecord(expiredMirrorId)] })
      : new Response(null, { status: 404 })
  })
  mockAccountInfo(agentKey)
  const submit = vi
    .spyOn(TopicCreateTransaction.prototype, 'execute')
    .mockRejectedValue(new Error('Unexpected submission'))
  const client = await createIdentityTopicClient(address, agentKey, 'prepare')

  try {
    await expect(
      client.confirm(expiredId, { action: 'prepare' }),
    ).resolves.toEqual({ status: 'pending' })
    nextRecord = 'confirmed'
    await expect(
      client.confirm(expiredId, { action: 'prepare' }),
    ).resolves.toEqual({ status: 'confirmed', topicId })
    nextRecord = 'inactive'
    await expect(
      client.confirm(expiredId, { action: 'prepare' }),
    ).resolves.toEqual({ status: 'inactive' })
    expect(submit).not.toHaveBeenCalled()
  } finally {
    client.close()
  }
})

test('decodes rotation fields in v1 profiles and requires the complete previous topic link', () => {
  const profile = {
    v: 1,
    kind: 'profile',
    uaid: 'agent',
    role: 'buyer',
    agentId: '301',
    previousTopic: '0.0.455',
    previousTopicClosedAt: '1800000000',
  } as const

  expect(decodeAuditMessage(encodeAuditMessage(profile), 1n)).toEqual(profile)
  expect(
    agentProfileSchema.safeParse({
      ...profile,
      previousTopicClosedAt: undefined,
    }).success,
  ).toBe(false)
  expect(
    agentProfileSchema.safeParse({ ...profile, agentId: 'not-a-number' })
      .success,
  ).toBe(false)
})

function mockAccountInfo(key: PrivateKey) {
  return vi
    .spyOn(AccountInfoQuery.prototype, 'execute')
    .mockImplementation(async function (this: AccountInfoQuery) {
      expect(this.accountId?.toString()).toBe(accountId)
      // Native query stub supplies the account fields used for key verification.
      return {
        accountId: AccountId.fromString(accountId),
        key: key.publicKey,
        accountMemo: 'Existing memo',
      } as unknown as AccountInfo
    })
}

function mockMirror(
  transactionResponse?: (url: URL) => Response,
  isHollow = false,
  evmAddress = address,
) {
  vi.stubGlobal('fetch', async (url: URL) => {
    expect(url.origin).toBe('https://testnet.mirrornode.hedera.com')
    if (url.pathname === `/api/v1/accounts/${address}`)
      return Response.json({
        account: accountId,
        evm_address: evmAddress,
        memo: '',
        key: isHollow
          ? null
          : { _type: 'ECDSA_SECP256K1', key: agentKey.publicKey.toStringRaw() },
      })
    if (transactionResponse) return transactionResponse(url)
    throw new Error(`Unexpected mirror request for ${url.pathname}`)
  })
}

function createRecord(id: string) {
  return {
    transaction_id: id,
    entity_id: topicId,
    name: 'CONSENSUSCREATETOPIC',
    result: 'SUCCESS',
  }
}
