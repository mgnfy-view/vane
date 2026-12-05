import { randomBytes } from 'node:crypto'

import { type Pool } from 'pg'

/** Exact signed payload stored by the web approval service. */
export type SignedApproval = {
  /** Base64url-encoded signing request. */
  readonly payload: string
  /** Base64url HMAC over the payload. */
  readonly signature: string
}

/** Insert immutable approvals and read them until their signed deadline. */
export function createApprovalStore(pool: Pool): {
  put: (
    approval: SignedApproval,
    deadlineSec: bigint,
    nowSec: bigint,
  ) => Promise<string>
  get: (id: string) => Promise<SignedApproval | undefined>
} {
  return {
    async put({ payload, signature }, deadlineSec, nowSec) {
      const id = randomBytes(16).toString('base64url')
      const { rows } = await pool.query<{ id: string }>(
        `WITH expired AS (
           DELETE FROM vane_approvals WHERE id IN (
             SELECT id FROM vane_approvals WHERE expires_at <= to_timestamp($5::bigint)
             ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED
           )
         )
         INSERT INTO vane_approvals (id, payload, signature, expires_at)
         VALUES ($1, $2, $3, to_timestamp($4::bigint))
         ON CONFLICT (signature) DO UPDATE SET signature = EXCLUDED.signature
         RETURNING id`,
        [id, payload, signature, deadlineSec.toString(), nowSec.toString()],
      )
      const approval = rows[0]
      if (!approval) throw new Error('Vane could not store the approval.')
      return approval.id
    },
    async get(id) {
      const { rows } = await pool.query<SignedApproval>(
        'SELECT payload, signature FROM vane_approvals WHERE id = $1',
        [id],
      )
      return rows[0]
    },
  }
}
