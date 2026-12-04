import {
  type Call,
  encodeSignRequest,
  type SignRequest,
  VaneError,
} from '@vane/sdk'

import { type Runtime } from './createRuntime.js'
import { signApprovalPayload } from './signApprovalPayload.js'

/** Create an expiring owner-bound approval with a server-authenticated payload. */
export async function buildApproval(
  runtime: Runtime,
  label: string,
  calls: readonly Call[],
  deadlineSec?: bigint,
): Promise<{
  status: 'approvalRequired'
  label: string
  deadlineSec: bigint
  summaries: readonly string[]
  url: string
}> {
  const { owner, approval, sdk } = runtime
  if (!owner || !approval)
    throw new VaneError(
      'Configure the owner and web approval service to propose this action.',
      { code: 'approvalUnavailable' },
    )

  const nowSec = BigInt(Math.floor(Date.now() / 1000))
  const defaultDeadlineSec = nowSec + 600n
  const deadline =
    deadlineSec !== undefined && deadlineSec < defaultDeadlineSec
      ? deadlineSec
      : defaultDeadlineSec
  if (deadline <= nowSec)
    throw new VaneError('The approval window has ended.', {
      code: 'approvalExpired',
    })

  const request: SignRequest = {
    version: 1,
    chainId: sdk.client.chain.id,
    signer: owner,
    deadline,
    label,
    calls,
  }
  const summaries: string[] = []
  for (const call of calls) {
    const { summary } = await sdk.describe(call, request)
    if (!summary)
      throw new VaneError(
        'The approval includes an unrecognized transaction.',
        { code: 'unrecognizedApproval' },
      )
    summaries.push(summary)
  }

  const payload = encodeSignRequest(request)
  const signature = signApprovalPayload(payload, approval.secret)
  const id = await approval.put({ payload, signature }, deadline).catch(() => {
    throw new VaneError(
      'The approval could not be stored. Try again in a moment.',
      {
        code: 'approvalUnavailable',
      },
    )
  })
  const url = new URL(`/sign/${id}`, approval.url)
  return {
    status: 'approvalRequired',
    label,
    deadlineSec: deadline,
    summaries,
    url: url.href,
  }
}
