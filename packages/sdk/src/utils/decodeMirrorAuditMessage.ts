import { type AuditMessage } from '../constants/auditMessageSchemas.js'
import { auditMessageLimitBytes } from '../constants/decisionTopic.js'
import { type MirrorTopicMessage } from '../makeMirror.js'
import { decodeAuditMessage } from './decodeAuditMessage.js'

/** Decode and validate a Mirror Node audit message. */
export function decodeMirrorAuditMessage(
  entry: MirrorTopicMessage,
): AuditMessage {
  const maxBase64Length = 4 * Math.ceil((auditMessageLimitBytes - 1) / 3)
  if (entry.message.length > maxBase64Length) {
    throw new RangeError(
      'HCS audit message must be smaller than 1 KB in UTF-8.',
    )
  }

  const bytes = Uint8Array.from(atob(entry.message), (value) =>
    value.charCodeAt(0),
  )
  return decodeAuditMessage(bytes, entry.sequence_number)
}
