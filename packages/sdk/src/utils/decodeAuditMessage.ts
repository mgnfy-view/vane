import {
  type AuditMessage,
  wireAuditMessageSchema,
} from '../constants/auditMessageSchemas.js'
import { auditMessageLimitBytes } from '../constants/decisionTopic.js'

/** Decode a UTF-8 message and enforce profile-first ordering by sequence number. */
export function decodeAuditMessage(
  bytes: Uint8Array,
  sequence: bigint,
): AuditMessage {
  if (bytes.length >= auditMessageLimitBytes) {
    throw new RangeError(
      'HCS audit message must be smaller than 1 KB in UTF-8.',
    )
  }

  const payload: unknown = JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(bytes),
  )
  const message = wireAuditMessageSchema.parse(payload)
  if (sequence < 1n || (sequence === 1n) !== (message.kind === 'profile')) {
    throw new TypeError(
      'HCS topic requires a profile at sequence 1 and decisions after it.',
    )
  }

  return message
}
