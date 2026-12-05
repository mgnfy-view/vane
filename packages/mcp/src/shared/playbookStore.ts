import { randomUUID } from 'node:crypto'

import { type Pool } from 'pg'
import { type Address } from 'viem'
import { z } from 'zod'

import { buyerDecisionData, sellerDecisionData } from '@vane/sdk'

import { address, limits, order, timestamp, uint128 } from '../schemas.js'

const selection = z.strictObject({
  orders: z.array(order).min(1).max(2),
  expirySec: timestamp,
  expectedUsageUnits: uint128,
  wallet: address,
  analysisId: z.uuid().optional(),
  auditData: buyerDecisionData.optional(),
  premiumLimits: limits.pick({
    epochPremiumBudget: true,
    agentAllowance: true,
    maxPremiumRateBps: true,
  }),
})
const grid = z
  .array(
    z.strictObject({
      strikeUsdc: uint128,
      ceilingUsdc: uint128,
    }),
  )
  .min(1)
  .max(32)

const pricing = z.strictObject({
  epoch: timestamp,
  feed: address,
  data: sellerDecisionData.extend({
    q: z.array(sellerDecisionData.shape.q.element).min(1).max(32),
  }),
})
type Pricing = z.output<typeof pricing>
type SellerData = z.output<typeof sellerDecisionData>

/** Database format shared by buyer candidates and opaque executable quotes. */
export type CoverSelection = z.output<typeof selection>

/** Store identity-bound selections and first-publication seller grids. */
export function playbookStore(parameters: {
  readonly pool: Pool
  readonly chainId: number
  readonly market: Address
  readonly owner: Address
  readonly delegate: Address
  readonly role: 'buyer' | 'underwriter'
}): {
  putAnalysis: (input: {
    id: string
    payload: unknown
    candidates: readonly { id: string; selection: CoverSelection }[]
    skip: {
      id: string
      epoch: bigint
      auditData: z.input<typeof buyerDecisionData>
    }
    expirySec: bigint
  }) => Promise<void>
  getSkip: (
    id: string,
    epoch: bigint,
  ) => Promise<z.output<typeof buyerDecisionData> | undefined>
  putPricing: (payload: Pricing) => Promise<string>
  getPricing: (id: string) => Promise<Pricing | undefined>
  setPublishedView: (key: string, data: SellerData) => Promise<void>
  getPublishedView: (key: string) => Promise<SellerData | undefined>
  putQuote: (candidateId: string, value: CoverSelection) => Promise<string>
  get: (
    id: string,
    kind: 'candidate' | 'quote',
  ) => Promise<CoverSelection | undefined>
  readGrid: (
    epoch: bigint,
    feed: Address,
  ) => Promise<{ terms: z.output<typeof grid>; frozen: boolean } | undefined>
  prepareGrid: (
    epoch: bigint,
    feed: Address,
    rows: z.output<typeof grid>,
    frozen: boolean,
  ) => Promise<z.output<typeof grid>>
  freezeGrid: (
    epoch: bigint,
    feed: Address,
    strikeUsdc: bigint,
    ceilingUsdc: bigint,
  ) => Promise<boolean>
} {
  const { pool, chainId, market, owner, delegate, role } = parameters
  const scope = [
    chainId,
    market.toLowerCase(),
    owner.toLowerCase(),
    delegate.toLowerCase(),
    role,
  ].join(':')
  // The owner and market identify the vault even if its delegated pricer changes.
  const gridScope = [chainId, market.toLowerCase(), owner.toLowerCase()].join(
    ':',
  )

  return {
    async putAnalysis({ id, payload, candidates, skip, expirySec }) {
      const connection = await pool.connect()
      try {
        await connection.query('BEGIN')
        await connection.query(
          'INSERT INTO vane_cover_analyses (id, scope, payload) VALUES ($1, $2, $3)',
          [id, scope, json(payload)],
        )
        for (const candidate of candidates) {
          await connection.query(
            `INSERT INTO vane_cover_selections (scope, id, kind, expiry_sec, payload)
             VALUES ($1, $2, 'candidate', $3, $4)`,
            [
              scope,
              candidate.id,
              candidate.selection.expirySec.toString(),
              json(candidate.selection),
            ],
          )
        }
        await connection.query(
          `INSERT INTO vane_cover_selections (scope, id, kind, expiry_sec, payload)
           VALUES ($1, $2, 'skip', $3, $4)`,
          [
            scope,
            skip.id,
            expirySec.toString(),
            json({
              analysisId: id,
              epoch: skip.epoch,
              auditData: skip.auditData,
            }),
          ],
        )
        await connection.query('COMMIT')
      } catch (error) {
        await connection.query('ROLLBACK')
        throw error
      } finally {
        connection.release()
      }
    },
    async getSkip(id, epoch) {
      const {
        rows: [row],
      } = await pool.query<{ payload: { auditData: unknown } }>(
        `SELECT payload FROM vane_cover_selections WHERE scope = $1 AND id = $2
          AND kind = 'skip' AND payload->>'epoch' = $3`,
        [scope, id, epoch.toString()],
      )
      return row ? buyerDecisionData.parse(row.payload.auditData) : undefined
    },
    async putPricing(payload) {
      const id = randomUUID()
      await pool.query(
        'INSERT INTO vane_seller_pricing (id, scope, payload) VALUES ($1, $2, $3)',
        [id, scope, json(payload)],
      )
      return id
    },
    async getPricing(id) {
      const {
        rows: [row],
      } = await pool.query<{ payload: unknown }>(
        'SELECT payload FROM vane_seller_pricing WHERE id = $1 AND scope = $2',
        [id, scope],
      )
      return row ? pricing.parse(row.payload) : undefined
    },
    async setPublishedView(key, data) {
      await pool.query(
        `INSERT INTO vane_published_views (scope, offer_key, payload) VALUES ($1, $2, $3)
         ON CONFLICT (scope, offer_key) DO UPDATE SET payload = EXCLUDED.payload`,
        [gridScope, key, json(data)],
      )
    },
    async getPublishedView(key) {
      const {
        rows: [row],
      } = await pool.query<{ payload: unknown }>(
        'SELECT payload FROM vane_published_views WHERE scope = $1 AND offer_key = $2',
        [gridScope, key],
      )
      return row ? sellerDecisionData.parse(row.payload) : undefined
    },
    async putQuote(candidateId, value) {
      // Re-quoting one candidate returns the same journal key, even across concurrent calls.
      const quoteId = randomUUID()
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO vane_cover_selections (scope, id, kind, candidate_id, expiry_sec, payload)
         VALUES ($1, $2, 'quote', $3, $4, $5)
         ON CONFLICT (scope, candidate_id) DO UPDATE SET candidate_id = EXCLUDED.candidate_id
         RETURNING id`,
        [scope, quoteId, candidateId, value.expirySec.toString(), json(value)],
      )
      const stored = rows[0]
      if (!stored) throw new Error('The cover quote could not be stored.')
      return stored.id
    },
    async get(id, kind) {
      const {
        rows: [row],
      } = await pool.query<{ payload: unknown }>(
        'SELECT payload FROM vane_cover_selections WHERE scope = $1 AND id = $2 AND kind = $3',
        [scope, id, kind],
      )
      return row ? selection.parse(row.payload) : undefined
    },
    async readGrid(epoch, feed) {
      const {
        rows: [row],
      } = await pool.query<{ terms: unknown; frozen: boolean }>(
        'SELECT terms, frozen FROM vane_seller_grids WHERE scope = $1 AND epoch = $2 AND feed = $3',
        [gridScope, epoch.toString(), feed],
      )
      return row
        ? { terms: grid.parse(row.terms), frozen: row.frozen }
        : undefined
    },
    async prepareGrid(epoch, feed, rows, frozen) {
      const {
        rows: [row],
      } = await pool.query<{ terms: unknown }>(
        `INSERT INTO vane_seller_grids (scope, epoch, feed, terms, frozen)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (scope, epoch, feed) DO UPDATE SET
           terms = CASE WHEN vane_seller_grids.frozen THEN vane_seller_grids.terms ELSE EXCLUDED.terms END,
           frozen = vane_seller_grids.frozen OR EXCLUDED.frozen
         RETURNING terms`,
        [gridScope, epoch.toString(), feed, json(rows), frozen],
      )
      if (!row) throw new Error('The strike grid could not be stored.')
      return grid.parse(row.terms)
    },
    async freezeGrid(epoch, feed, strikeUsdc, ceilingUsdc) {
      const { rowCount } = await pool.query(
        `UPDATE vane_seller_grids SET frozen = true
         WHERE scope = $1 AND epoch = $2 AND feed = $3 AND terms @> $4::jsonb`,
        [
          gridScope,
          epoch.toString(),
          feed,
          json([{ strikeUsdc, ceilingUsdc }]),
        ],
      )
      return rowCount === 1
    },
  }
}

function json(value: unknown) {
  return JSON.stringify(value, (_, item: unknown) =>
    typeof item === 'bigint' ? item.toString() : item,
  )
}
