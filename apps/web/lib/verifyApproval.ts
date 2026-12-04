import { type Address } from 'viem'

import { verifyApprovalPayload } from '@vane/mcp/approval'
import { decodeSignRequest, type Vane } from '@vane/sdk'

import { type ApprovalReview, signedApprovalSchema } from './approvalSchema'

/** Verify a signed approval and describe only calls recognized by the configured SDK. */
export async function verifyApproval(
  sdk: Vane,
  secret: string,
  raw: unknown,
  signer?: Address,
): Promise<ApprovalReview> {
  const { payload, signature } = signedApprovalSchema.parse(raw)
  const expectedSigner = signer ?? decodeSignRequest(payload).signer
  const request = verifyApprovalPayload({
    payload,
    signature,
    secret,
    signer: expectedSigner,
    chainId: sdk.client.chain.id,
  })
  const summaries: string[] = []

  for (const call of request.calls) {
    const description = await sdk.describe(call, request)
    if (!description.summary)
      throw new Error('An approval call could not be recognized.')
    summaries.push(description.summary)
  }

  const current = await sdk.client.publicClient.getBlockNumber()
  // A checkpoint identifies the deployment even across independent Anvil instances.
  const blockNumber = current > 5n ? current - 5n : 0n
  const block = await sdk.client.publicClient.getBlock({ blockNumber })
  if (!block.hash)
    throw new Error('The configured relay did not return a block hash.')
  return {
    chainId: request.chainId,
    signer: request.signer,
    label: request.label,
    deadlineSec: request.deadline.toString(),
    summaries,
    checkpoint: { number: blockNumber.toString(), hash: block.hash },
  }
}
