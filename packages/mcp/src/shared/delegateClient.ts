import { createHash } from 'node:crypto'

import { type Address, getAddress, type Hex } from 'viem'
import { z } from 'zod'

import { VaneError } from '@vane/sdk'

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
  }
}

async function post(url: URL, token: string, path: string, body?: unknown) {
  try {
    const response = await fetch(new URL(path, url), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
    })
    if (!response.ok) throw new Error('Delegate signer request failed.')
    return (await response.json()) as unknown
  } catch {
    throw new VaneError('The delegate signer is unavailable.', {
      code: 'signerUnavailable',
    })
  }
}
