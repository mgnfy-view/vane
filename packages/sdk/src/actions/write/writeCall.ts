import {
  type Address,
  type Hash,
  parseEventLogs,
  type TransactionReceipt,
} from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { VaneError, type VaneErrorType } from '../../errors/VaneError.js'
import { explain } from '../../explain.js'
import { type UnsignedCall } from '../../types.js'
import { estimateCallGas } from '../../utils/buildCall.js'

// ==================== Types ====================

/** A prebuilt unsigned transaction or a builder whose failures should be explained. */
export type WriteCallParameters = (
  | {
      readonly call: UnsignedCall
      readonly build?: never
      readonly approvedGas?: true
    }
  | {
      readonly approvedGas?: never
      readonly call?: never
      readonly build: (sender: Address) => UnsignedCall | Promise<UnsignedCall>
    }
) & {
  /** Observe the submitted transaction hash before confirmation. */
  readonly onSubmitted?: (hash: Hash) => void
}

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
  const { call, build, onSubmitted } = parameters
  const { walletClient, publicClient, chain, managedSigner } = client
  const signer =
    managedSigner?.address ?? client.account ?? walletClient?.account
  if ((!walletClient && !managedSigner) || !signer)
    throw new VaneError('A wallet client and signer are required to write.', {
      code: 'missingSigner',
    })

  try {
    const built =
      call ??
      (await build(typeof signer === 'string' ? signer : signer.address))
    if (
      built.chainId !== chain.id ||
      (await (managedSigner
        ? publicClient
        : (walletClient ?? publicClient)
      ).getChainId()) !== chain.id
    ) {
      throw new VaneError(
        'Switch your wallet to the transaction’s Hedera network.',
        { code: 'wrongChain' },
      )
    }

    const { to, data, value } = built
    // A verified owner approval already authenticates the exact gas allowance.
    const { gas } =
      parameters.approvedGas && !managedSigner
        ? built
        : await estimateCallGas(client, {
            sender: typeof signer === 'string' ? signer : signer.address,
            call: built,
          })
    await publicClient.call({ account: signer, to, data, value, gas })

    const hash = managedSigner
      ? await managedSigner.submit({ ...built, gas })
      : await walletClient?.sendTransaction({
          account: signer,
          chain,
          to,
          data,
          value,
          gas,
        })
    if (!hash)
      throw new VaneError('A wallet client is required to write.', {
        code: 'missingSigner',
      })
    try {
      onSubmitted?.(hash)
    } catch {
      // A progress notification must not interrupt receipt tracking.
    }
    const receipt = await publicClient
      .waitForTransactionReceipt({
        hash,
        timeout: 60_000,
      })
      .catch((cause: unknown) => {
        throw new VaneError(
          'The transaction was submitted. Check its receipt before retrying.',
          {
            code: 'confirmationPending',
            data: { hash },
            cause,
          },
        )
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
