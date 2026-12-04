import { createHmac, timingSafeEqual } from 'node:crypto'

import { type Address, isAddressEqual } from 'viem'

import { decodeSignRequest, type SignRequest } from '@vane/sdk'

/** Server-side inputs for verifying an owner approval link. */
export type VerifyApprovalParameters = {
  /** Exact encoded signing request. */
  readonly payload: string
  /** Base64url HMAC over the payload. */
  readonly signature: string
  /** Shared server-only secret. */
  readonly secret: string
  /** Connected wallet address when revalidating a request for signing. */
  readonly signer?: Address
  /** Chain ID of the configured deployment. */
  readonly chainId: number
  /** Current Unix seconds, injectable for verification. */
  readonly nowSec?: bigint
}

/** Validate authentication, expected party, deadline, and deployment chain before displaying a request. */
export function verifyApprovalPayload(
  parameters: VerifyApprovalParameters,
): SignRequest {
  const {
    payload,
    signature,
    secret,
    signer,
    chainId,
    nowSec = BigInt(Math.floor(Date.now() / 1000)),
  } = parameters
  if (
    secret.length < 32 ||
    payload.length > 96_000 ||
    !/^[A-Za-z0-9_-]{43}$/.test(signature)
  )
    throw new Error('Invalid approval link.')

  const expected = signApprovalPayload(payload, secret)
  if (!timingSafeEqual(Buffer.from(expected), Buffer.from(signature)))
    throw new Error('Invalid approval signature.')

  const request = decodeSignRequest(payload)
  if (
    request.chainId !== chainId ||
    (signer !== undefined && !isAddressEqual(request.signer, signer))
  )
    throw new Error('This approval belongs to a different signer or network.')
  if (request.deadline <= nowSec) throw new Error('This approval has expired.')
  return request
}

/** Authenticate the exact base64url payload with a server-only SHA-256 HMAC. */
export function signApprovalPayload(payload: string, secret: string): string {
  return createHmac('sha256', secret)
    .update(payload, 'utf8')
    .digest('base64url')
}
