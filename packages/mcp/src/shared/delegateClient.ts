import { createHash } from 'node:crypto'

import { type Address, getAddress, type Hex } from 'viem'
import { z } from 'zod'

import { networks, VaneError } from '@vane/sdk'
import { type Decision } from '@vane/sdk/hcs'

import {
  type IdentityTopicOperation,
  identityTopicErrorCodeSchema,
  identityTopicResultSchema,
} from './identityTopicOperation.js'
import { decisionReceiptSchema } from './publishDecision.js'

const addressSchema = z
  .string()
  .regex(/^0x[\da-f]{40}$/i)
  .transform((value) => getAddress(value))
const signedSchema = z
  .string()
  .regex(/^0x(?:[\da-f]{2})+$/i)
  .transform((value) => value as Hex)

/** Provision and use a delegate through the private signing service. */
export async function delegateClient(parameters: {
  readonly url: URL
  readonly token: string
  readonly chainId: number
  readonly market: Address
  readonly owner: Address
  readonly role: 'buyer' | 'underwriter'
}): Promise<{
  readonly address: Address
  readonly sign: (transaction: Hex) => Promise<Hex>
  readonly decision?: (
    topicId: string,
    message: Decision,
  ) => Promise<{ transactionId: string; sequence?: bigint }>
  readonly identityTopic: (
    operation: IdentityTopicOperation,
  ) => Promise<{ readonly topicId: string }>
}> {
  const { url, token, chainId, market, owner, role } = parameters
  const id = createHash('sha256')
    .update(`${chainId}:${market}:${owner}:${role}`)
    .digest('hex')
  const path = `/delegates/${id}`

  const provisioned = z
    .object({ address: addressSchema })
    .parse(await post(url, token, path))
  return {
    address: provisioned.address,
    async sign(transaction) {
      const result = await post(url, token, `${path}/sign`, { transaction })
      return z.object({ transaction: signedSchema }).parse(result).transaction
    },
    async decision(topicId, { epoch, ...message }) {
      if (chainId !== networks.testnet.chain.id)
        throw new TypeError('Decision topics require Hedera Testnet.')

      const result = decisionReceiptSchema.parse(
        await post(
          url,
          token,
          `${path}/decision`,
          { topicId, message: { ...message, epoch: epoch.toString() } },
          45_000,
        ),
      )
      return {
        transactionId: result.transactionId,
        ...(result.sequence === undefined
          ? {}
          : { sequence: BigInt(result.sequence) }),
      }
    },
    async identityTopic(operation) {
      if (chainId !== networks.testnet.chain.id)
        throw new TypeError('Identity topics require Hedera Testnet.')

      const result = await post(
        url,
        token,
        `${path}/identity-topic`,
        operation,
        60_000,
      )
      return identityTopicResultSchema.parse(result)
    },
  }
}

async function post(
  url: URL,
  token: string,
  path: string,
  body?: unknown,
  timeoutMs = 5_000,
) {
  try {
    const response = await fetch(new URL(path, url), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (response.status === 409 && path.endsWith('/identity-topic')) {
      const failure = z
        .object({ code: identityTopicErrorCodeSchema, message: z.string() })
        .parse(await response.json())
      throw new VaneError(failure.message, { code: failure.code })
    }
    if (!response.ok) throw new Error('Delegate signer request failed.')
    return (await response.json()) as unknown
  } catch (error) {
    if (error instanceof VaneError) throw error
    throw new VaneError('The delegate signer is unavailable.', {
      code: 'signerUnavailable',
    })
  }
}
