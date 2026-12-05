import { verifyApprovalPayload } from '@vane/mcp/approval'
import { createApprovalStore } from '@vane/mcp/shared'

import {
  approvalSubmissionSchema,
  signedApprovalSchema,
} from '../../../lib/approvalSchema'
import { verifyApproval } from '../../../lib/verifyApproval'
import { webDatabase } from '../../../lib/webDatabase'
import { webRuntime } from '../../../lib/webRuntime'

export const runtime = 'nodejs'

const maxBodyBytes = 100_000

/** Publish an authenticated proposal from a standalone MCP server. */
export async function PUT(request: Request): Promise<Response> {
  const config = await webRuntime()
  if (config.status !== 'ready' || !config.secret) return unavailable()

  let signed: ReturnType<typeof signedApprovalSchema.parse>
  let deadlineSec: bigint
  let nowSec: bigint
  try {
    signed = signedApprovalSchema.parse(await readBody(request))
    nowSec = (
      await config.sdk.client.publicClient.getBlock({ blockTag: 'latest' })
    ).timestamp
    const approval = verifyApprovalPayload({
      ...signed,
      secret: config.secret,
      chainId: config.sdk.client.chain.id,
      nowSec,
    })
    deadlineSec = approval.deadline
  } catch {
    return reply({ error: 'This proposal is invalid or expired.' }, 400)
  }

  try {
    const pool = await webDatabase()
    if (!pool) return unavailable()
    const approvalId = await createApprovalStore(pool).put(
      signed,
      deadlineSec,
      nowSec,
    )
    return reply({ approvalId }, 201)
  } catch {
    return unavailable()
  }
}

/** Revalidate a stored approval for the active wallet before passing it for signing. */
export async function POST(request: Request): Promise<Response> {
  const config = await webRuntime()
  if (config.status !== 'ready' || !config.secret) return unavailable()

  try {
    const { signer, approvalId } = approvalSubmissionSchema.parse(
      await readBody(request),
    )
    const pool = await webDatabase()
    if (!pool) return unavailable()
    const signed = await createApprovalStore(pool).get(approvalId)
    if (!signed)
      return reply(
        { error: 'This approval was not found or has expired.' },
        404,
      )
    const approval = await verifyApproval(
      config.sdk,
      config.secret,
      signed,
      signer,
    )
    return reply({ ...approval, payload: signed.payload }, 200)
  } catch {
    return reply(
      {
        error:
          'This approval is invalid, expired, or belongs to a different wallet.',
      },
      400,
    )
  }
}

async function readBody(request: Request): Promise<unknown> {
  const reader = request.body?.getReader()
  if (!reader) throw new Error('Missing approval request.')
  const chunks: Uint8Array[] = []
  let totalBytes = 0

  try {
    for (;;) {
      const result = await reader.read()
      if (result.done) break
      totalBytes += result.value.length
      if (totalBytes > maxBodyBytes) {
        await reader.cancel()
        throw new Error('Approval request is too large.')
      }
      chunks.push(result.value)
    }
  } finally {
    reader.releaseLock()
  }

  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function unavailable() {
  return reply({ error: 'Approvals are unavailable in this deployment.' }, 503)
}

function reply(value: unknown, status: number) {
  return Response.json(value, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  })
}
