import {
  type Address,
  getAddress,
  isAddressEqual,
  parseEventLogs,
  type TransactionReceipt,
} from 'viem'

import { abis } from '../constants/abis.js'
import { type Deployment } from '../deploymentFor.js'

/** Resolve a new contract from a successful event emitted for the expected owner and delegate. */
export function resolveCreation(
  deployment: Deployment,
  receipt: TransactionReceipt,
  owner: Address,
  delegate: Address,
  kind: 'wallet' | 'vault',
): Address {
  if (receipt.status !== 'success') throw new Error('Setup creation reverted.')

  const matches = (
    emitter: Address,
    actualOwner: Address,
    actualDelegate: Address,
    expectedEmitter: Address,
  ) =>
    isAddressEqual(emitter, expectedEmitter) &&
    isAddressEqual(actualOwner, owner) &&
    isAddressEqual(actualDelegate, delegate)

  if (kind === 'wallet') {
    const event = parseEventLogs({
      abi: abis.factory,
      eventName: 'WalletCreated',
      logs: receipt.logs,
    }).find(({ address, args }) =>
      matches(address, args._owner, args._agent, deployment.factory),
    )
    if (event) return getAddress(event.args._wallet)
  } else {
    const event = parseEventLogs({
      abi: abis.market,
      eventName: 'VaultCreated',
      logs: receipt.logs,
    }).find(({ address, args }) =>
      matches(address, args._owner, args._pricer, deployment.market),
    )
    if (event) return getAddress(event.args._vault)
  }

  throw new Error(`No matching ${kind} creation event in receipt.`)
}
