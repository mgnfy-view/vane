import { createHmac } from 'node:crypto'

/** Authenticate the exact base64url payload with a server-only SHA-256 HMAC. */
export function signApprovalPayload(payload: string, secret: string): string {
  return createHmac('sha256', secret)
    .update(payload, 'utf8')
    .digest('base64url')
}
