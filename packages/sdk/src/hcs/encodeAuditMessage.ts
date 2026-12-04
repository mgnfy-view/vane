import { type AuditMessage } from '../constants/auditMessageSchemas.js'
import { decodeAuditMessage } from '../utils/decodeAuditMessage.js'

/** Serialize a validated audit message as compact JSON under 1 KB in UTF-8. */
export function encodeAuditMessage(message: AuditMessage): Uint8Array {
  const bytes = new TextEncoder().encode(
    JSON.stringify(message, (_key, value: unknown) =>
      typeof value === 'bigint' ? value.toString() : value,
    ),
  )

  // Validate the bytes the reader will receive, including multibyte input.
  decodeAuditMessage(bytes, message.kind === 'profile' ? 1n : 2n)
  return bytes
}
