import { type Address, type Hash, isAddress, isHash } from 'viem'
import { z } from 'zod'

/** Verify the size and wire encoding before decoding an approval link. */
export const approvalLinkSchema = z.strictObject({
  payload: z
    .string()
    .min(1)
    .max(96_000)
    .regex(/^[A-Za-z0-9_-]+$/),
  signature: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
})

/** Approval revalidation request from the browser. */
export const approvalSubmissionSchema = approvalLinkSchema.extend({
  signer: z.custom<Address>(
    (value) => typeof value === 'string' && isAddress(value),
  ),
})

/** Public approval data returned after the server has verified the link. */
export const approvalReviewSchema = z.object({
  chainId: z.number().int().positive(),
  signer: z.custom<Address>(
    (value) => typeof value === 'string' && isAddress(value),
  ),
  label: z.string(),
  deadlineSec: z.string().regex(/^\d+$/),
  summaries: z.array(z.string()).nonempty(),
  checkpoint: z.object({
    number: z.string().regex(/^\d+$/),
    hash: z.custom<Hash>((value) => typeof value === 'string' && isHash(value)),
  }),
})

/** A validated wire approval review. */
export type ApprovalReview = z.output<typeof approvalReviewSchema>
