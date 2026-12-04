import { z } from 'zod'

import { type SignedApproval } from './shared/createApprovalStore.js'

const receipt = z.object({
  approvalId: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
})

/** Publish a standalone MCP approval to the configured web app and return its opaque ID. */
export async function publishApproval(
  url: string,
  approval: SignedApproval,
): Promise<string> {
  const response = await fetch(new URL('/api/approvals', url), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(approval),
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) throw new Error('Vane could not publish the approval.')
  return receipt.parse(await response.json()).approvalId
}
