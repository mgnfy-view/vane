import { z } from 'zod'

const uint = z.string().regex(/^(0|[1-9]\d*)$/)
const int = z.string().regex(/^-?(0|[1-9]\d*)$/)
const forecast = z
  .array(z.tuple([uint, z.number().int().min(1).max(10_000)]))
  .min(1)
  .max(5)
const kind = z.enum(['single', 'split', 'smaller', 'skip'])

/** The calculation shown on a buyer decision card. */
export const buyerDecisionData = z.strictObject({
  modelId: z.string().min(1).optional(),
  f: forecast,
  c: z.strictObject({ k: kind, u: uint, p: uint, e: int, w: uint, s: uint }),
  r: z
    .array(z.tuple([kind, int, z.string().optional()]))
    .max(3)
    .optional(),
})

/** The forecast and terms shown on a seller decision card. */
export const sellerDecisionData = z.strictObject({
  modelId: z.string().min(1).optional(),
  f: forecast,
  l: uint,
  q: z
    .array(z.tuple([uint, uint, uint]))
    .min(1)
    .max(8),
})
