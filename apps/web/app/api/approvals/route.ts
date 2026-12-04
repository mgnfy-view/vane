import { getAddress } from 'viem'

import { approvalSubmissionSchema } from '../../../lib/approvalSchema'
import { verifyApproval } from '../../../lib/verifyApproval'
import { webRuntime } from '../../../lib/webRuntime'

export const runtime = 'nodejs'

const maxBodyBytes = 100_000

/** Revalidate a signed approval for the active wallet before opening it for signing. */
export async function POST(request: Request): Promise<Response> {
  const config = await webRuntime()
  if (config.status !== 'ready' || !config.secret)
    return reply(
      { error: 'Approvals are unavailable in this deployment.' },
      503,
    )

  try {
    const body = approvalSubmissionSchema.parse(await readBody(request))
    const { signer, ...link } = body
    const approval = await verifyApproval(
      config.sdk,
      config.secret,
      link,
      getAddress(signer),
    )
    return reply(approval, 200)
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

function reply(value: unknown, status: number) {
  return Response.json(value, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  })
}
