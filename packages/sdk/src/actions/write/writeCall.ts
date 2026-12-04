import { parseEventLogs, type TransactionReceipt } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { VaneError, type VaneErrorType } from '../../errors/VaneError.js'
import { explain } from '../../explain.js'
import { type UnsignedCall } from '../../types.js'

// ==================== Types ====================

/** A prebuilt unsigned transaction or a builder whose failures should be explained. */
export type WriteCallParameters =
  | { readonly call: UnsignedCall; readonly build?: never }
  | { readonly call?: never; readonly build: () => UnsignedCall }

/** Confirmed receipt with decoded Vane and ERC-20 events. */
export type WriteCallReturnType = TransactionReceipt & {
  /** Decoded events; use each emitter address to associate events with a deployment. */
  readonly events: ReturnType<typeof parseEventLogs>
}

/** Validation, simulation, submission, or confirmation failure. */
export type WriteCallErrorType = VaneErrorType

const eventAbi = [
  ...abis.market,
  ...abis.wallet,
  ...abis.vault,
  ...abis.factory,
  ...abis.feed,
  ...abis.usdc,
]

// ==================== Action ====================

/**
 * Simulate from the intended signer, submit, and return a successful decoded receipt.
 * @example await writeCall(client, { call })
 */
export async function writeCall(
  client: VaneClient,
  parameters: WriteCallParameters,
): Promise<WriteCallReturnType> {
  const { call, build } = parameters
  const { walletClient, publicClient, chain } = client
  const signer = client.account ?? walletClient?.account
  if (!walletClient || !signer)
    throw new VaneError('A wallet client and signer are required to write.', {
      code: 'missingSigner',
    })

  try {
    const transaction = call ?? build()
    if (
      transaction.chainId !== chain.id ||
      (await walletClient.getChainId()) !== chain.id
    ) {
      throw new VaneError(
        'Switch your wallet to the transaction’s Hedera network.',
        { code: 'wrongChain' },
      )
    }

    const { to, data, value, gas } = transaction
    await publicClient.call({ account: signer, to, data, value, gas })

    const hash = await walletClient.sendTransaction({
      account: signer,
      chain,
      to,
      data,
      value,
      gas,
    })
    const receipt = await publicClient.waitForTransactionReceipt({
      hash,
      timeout: 60_000,
    })
    if (receipt.status !== 'success')
      throw new VaneError('The submitted transaction reverted.', {
        code: 'transactionReverted',
        data: { hash },
      })

    return {
      ...receipt,
      events: parseEventLogs({ abi: eventAbi, logs: receipt.logs }),
    }
  } catch (error) {
    if (error instanceof VaneError) throw error
    const { code, sentence, data } = explain(error)
    throw new VaneError(sentence, { code, data, cause: error })
  }
}
