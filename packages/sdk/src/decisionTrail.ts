import { type ReadDecisionTrailReturnType } from './actions/read/readDecisionTrail.js'
import { type AuditMessage } from './constants/auditMessageSchemas.js'
import { type MirrorPageOptions } from './makeMirror.js'

/** Read and append validated messages using the environment's decision trail. */
export interface DecisionTrail {
  readonly read: (
    topicId: string,
    options?: MirrorPageOptions,
  ) => ReadDecisionTrailReturnType
  readonly append: (
    topicId: string,
    message: AuditMessage,
  ) => Promise<{ transactionId?: string; sequence?: bigint }>
}
