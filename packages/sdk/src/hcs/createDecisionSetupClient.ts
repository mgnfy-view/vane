import {
  type AccountId,
  AccountUpdateTransaction,
  type Client,
  PrecheckStatusError,
  type PrivateKey,
  PublicKey,
  Status,
  TopicCreateTransaction,
  TopicInfoQuery,
  TopicMessageSubmitTransaction,
  type Transaction,
  type TransactionReceipt,
  TransactionReceiptQuery,
} from '@hiero-ledger/sdk'

import { readDecisionProfile } from '../actions/read/readDecisionProfile.js'
import { hederaEntityIdSchema } from '../constants/decisionTopic.js'
import { networks } from '../constants/networks.js'
import { VaneError } from '../errors/VaneError.js'
import { makeMirror } from '../makeMirror.js'
import { parseDecisionTopicMemo } from '../utils/parseDecisionTopicMemo.js'
import { decisionTopicMemo } from './decisionTopicMemo.js'
import { readAgentAccountMemo } from './readAgentAccountMemo.js'
import { type DecisionSetupClient } from './setupDecisionTopic.js'

/** Native operations for an agent whose account is the operator and submit signer. */
export function createDecisionSetupClient(
  client: Client,
  account: AccountId,
  agentKey: PrivateKey,
): DecisionSetupClient {
  const accountId = hederaEntityIdSchema.parse(account.toString())
  const mirror = makeMirror(networks.testnet.mirrorUrl)
  const publicKey = agentKey.publicKey.toStringDer()

  return {
    accountId,
    async readConfirmedTopic() {
      return parseDecisionTopicMemo(
        await readAgentAccountMemo(client, account, agentKey),
      )
    },
    createdTopics: () => mirror.createdTopics(accountId),
    async topicSequence(topicId) {
      try {
        const info = await new TopicInfoQuery()
          .setTopicId(topicId)
          .execute(client)
        if (
          info.submitKey instanceof PublicKey &&
          info.submitKey.toStringDer() === publicKey
        ) {
          return info.sequenceNumber.toBigInt()
        }
        return undefined
      } catch (error) {
        if (
          error instanceof PrecheckStatusError &&
          error.status === Status.InvalidTopicId
        )
          return undefined
        throw error
      }
    },
    readProfile: (topicId) => readDecisionProfile(mirror, { topicId }),
    async createDecisionTopic() {
      const transaction = new TopicCreateTransaction().setSubmitKey(
        agentKey.publicKey,
      )
      const receipt = await confirmTransaction(client, transaction)
      if (!receipt.topicId)
        throw new VaneError(
          'Hedera returned no topic ID for the confirmed creation.',
          { code: 'topicCreationFailed' },
        )
      return receipt.topicId.toString()
    },
    async writeDecisionTopicMemo(topicId) {
      await confirmTransaction(
        client,
        new AccountUpdateTransaction()
          .setAccountId(account)
          .setAccountMemo(decisionTopicMemo(topicId)),
      )
    },
    async postProfile(topicId, bytes) {
      const transaction = new TopicMessageSubmitTransaction()
        .setTopicId(topicId)
        .setMessage(bytes)
        .setMaxChunks(1)
      const receipt = await confirmTransaction(client, transaction)
      if (receipt.topicSequenceNumber === null)
        throw new VaneError(
          'Hedera returned no sequence number for the agent profile.',
          { code: 'invalidProfileSequence' },
        )
      return receipt.topicSequenceNumber.toBigInt()
    },
  }
}

async function confirmTransaction(
  client: Client,
  transaction: Transaction,
): Promise<TransactionReceipt> {
  // Freeze the exact transaction ID so a lost response can be reconciled without another submission.
  const frozen = transaction
    .setRegenerateTransactionId(false)
    .freezeWith(client)
  const transactionId = frozen.transactionId
  if (!transactionId)
    throw new VaneError('Hedera did not assign a setup transaction ID.', {
      code: 'setupTransactionFailed',
    })

  try {
    const response = await frozen.execute(client)
    return await response.getReceipt(client)
  } catch (submissionError) {
    try {
      return await new TransactionReceiptQuery()
        .setTransactionId(transactionId)
        .execute(client)
    } catch (receiptError) {
      throw new VaneError(
        'Hedera could not confirm the setup transaction. Rerun setup to resume from Hedera.',
        {
          code: 'setupTransactionUnconfirmed',
          cause: new AggregateError([submissionError, receiptError]),
          data: { transactionId: transactionId.toString() },
        },
      )
    }
  }
}
