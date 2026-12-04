import { AccountId, Client, type PrivateKey } from '@hiero-ledger/sdk'

import { type Network } from '../constants/networks.js'
import { VaneError } from '../errors/VaneError.js'
import { createDecisionSetupClient } from './createDecisionSetupClient.js'
import { encodeDecision } from './encodeDecision.js'
import {
  type LogDecisionParameters,
  type LogDecisionReturnType,
  logDecision,
} from './logDecision.js'
import {
  type SetupDecisionTopicParameters,
  type SetupDecisionTopicReturnType,
  setupDecisionTopic,
} from './setupDecisionTopic.js'

/** Native network and agent account authorized to pay Hedera fees. */
export type CreateHcsParameters = {
  /** Hedera network. */
  readonly network: Network
  /** Funded native fee payer and agent account. */
  readonly accountId: string | AccountId
  /** Native operator and topic submit signer. */
  readonly agentKey: PrivateKey
}

/** Agent-bound consensus service operations. */
export type Hcs = {
  /** Reuse or provision this agent's canonical audit topic. */
  readonly setupDecisionTopic: (
    parameters: SetupDecisionTopicParameters,
  ) => Promise<SetupDecisionTopicReturnType>
  /** Submit a decision to this agent's published topic. */
  readonly logDecision: (
    parameters: LogDecisionParameters,
  ) => Promise<LogDecisionReturnType>
  /** Close native network connections. */
  readonly close: () => void
}

/** Bind native HCS actions to an agent account, with a request timeout in milliseconds. */
export function createHcs(parameters: CreateHcsParameters): Hcs {
  const { network, accountId, agentKey } = parameters
  if (network !== 'testnet')
    throw new TypeError('Vane only supports Hedera testnet.')

  const account =
    typeof accountId === 'string' ? AccountId.fromString(accountId) : accountId
  const client = Client.forTestnet()
    .setOperator(account, agentKey)
    .setRequestTimeout(15_000)
    .setMaxAttempts(3)
    .setDefaultRegenerateTransactionId(false)
  const setup = createDecisionSetupClient(client, account, agentKey)

  return {
    setupDecisionTopic: (parameters) => setupDecisionTopic(setup, parameters),
    async logDecision(parameters) {
      const bytes = encodeDecision(parameters.message)
      const topicId = await setup.readConfirmedTopic()
      const sequence =
        topicId === parameters.topicId
          ? await setup.topicSequence(topicId)
          : undefined
      if (
        sequence === undefined ||
        sequence === 0n ||
        (await setup.readProfile(parameters.topicId)).status !== 'ready'
      ) {
        throw new VaneError(
          'Run decision topic setup before logging to this topic.',
          { code: 'decisionTopicNotReady' },
        )
      }
      return logDecision(client, { topicId: parameters.topicId, bytes })
    },
    close: () => client.close(),
  }
}
