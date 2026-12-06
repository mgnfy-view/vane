import { z } from 'zod'

import {
  type Call,
  encodeSignRequest,
  estimateOwnerSetupGas,
  type SignRequest,
  VaneError,
} from '@vane/sdk'

import { signApprovalPayload } from './approval/signatures.js'
import { type Runtime } from './createRuntime.js'
import { type SignedApproval } from './shared/createApprovalStore.js'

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

  const { timestamp: nowSec } = await sdk.client.publicClient.getBlock({
    blockTag: 'latest',
  })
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
  const prepared: Call[] = []
  for (const call of calls) {
    const description = await sdk.describe(call, request)
    if (!description.summary)
      throw new VaneError(
        'The approval includes an unrecognized transaction.',
        { code: 'unrecognizedApproval' },
      )
    summaries.push(description.summary)
    prepared.push(
      ownerSetupActions.has(description.action)
        ? await estimateOwnerSetupGas(sdk.client, { owner, call })
        : call,
    )
  }

  const payload = encodeSignRequest({ ...request, calls: prepared })
  const signature = signApprovalPayload(payload, approval.secret)
  const id = await approval
    .put({ payload, signature }, deadline, nowSec)
    .catch(() => {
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

const ownerSetupActions = new Set([
  'createWallet',
  'createVault',
  'setAgent',
  'setPricer',
  'setLimits',
  'setCoverCaps',
  'clearCoverCaps',
  'setRiskLimits',
  'transferUsdc',
  'registerAgentIdentity',
  'updateAgentIdentity',
])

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
