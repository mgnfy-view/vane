import { BaseError } from 'viem'

// ==================== Types ====================

/** An SDK error with viem's cause traversal. */
export type VaneErrorType = VaneError

/** Structured context for the failure. */
export type VaneErrorOptions = {
  /** Stable failure code or decoded contract error name. */
  readonly code: string
  /** Decoded error arguments or transaction metadata. */
  readonly data?: unknown
  /** Underlying failure. */
  readonly cause?: unknown
  /** Additional diagnostic text. */
  readonly details?: string
}

// ==================== Error ====================

/** An SDK error carrying a user-facing sentence, code, data, and cause. */
export class VaneError extends BaseError {
  /** Stable code used by callers. */
  readonly code: string
  /** Structured error arguments or transaction metadata. */
  readonly data: unknown

  constructor(shortMessage: string, options: VaneErrorOptions) {
    const { code, data, cause, details } = options
    super(shortMessage, {
      name: 'VaneError',
      ...(cause instanceof Error ? { cause } : {}),
      ...(details === undefined ? {} : { details }),
    })
    this.code = code
    this.data = data
    if (cause !== undefined && !(cause instanceof Error)) {
      // Error.cause permits provider objects as well as Error instances.
      Object.defineProperty(this, 'cause', { value: cause, configurable: true })
    }
  }
}
