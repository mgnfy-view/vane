import {
  type Decision,
  decisionSchema,
} from '../constants/auditMessageSchemas.js'
import { encodeAuditMessage } from '../utils/encodeAuditMessage.js'

/** Encode a validated single-chunk HCS decision. */
export function encodeDecision(message: Decision): Uint8Array {
  return encodeAuditMessage(decisionSchema.parse(message))
}
