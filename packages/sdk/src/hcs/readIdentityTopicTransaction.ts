import { z } from 'zod'

import { hederaEntityIdSchema } from '../constants/decisionTopic.js'
import { networks } from '../constants/networks.js'

type TransactionResult =
  | { status: 'confirmed'; topicId?: string }
  | { status: 'inactive' }
  | { status: 'pending' }

const transactions = z.object({
  transactions: z.array(
    z.object({
      entity_id: hederaEntityIdSchema.nullable(),
      name: z.string(),
      result: z.string(),
      transaction_id: z.string(),
    }),
  ),
})

/** Reconcile an expired submission using its exact transaction ID on the Testnet mirror. */
export async function readIdentityTopicTransaction(parameters: {
  readonly transactionId: string
  readonly transactionName: string
  readonly expiresAt: string
}): Promise<TransactionResult> {
  const { transactionId, transactionName, expiresAt } = parameters
  const latest = new URL('/api/v1/transactions', networks.testnet.mirrorUrl)
  latest.searchParams.set('timestamp', `gt:${expiresAt}`)
  latest.searchParams.set('limit', '1')
  const watermark = await read(latest)
  const pastExpiry = watermark !== undefined && watermark.length > 0

  // The Mirror Node imports ordered, hash-linked record files. Check the
  // exact ID after the mirror has indexed past its validity window.
  const exact = new URL(
    `/api/v1/transactions/${encodeURIComponent(transactionId)}`,
    networks.testnet.mirrorUrl,
  )
  exact.searchParams.set('nonce', '0')
  exact.searchParams.set('scheduled', 'false')
  const records = (await read(exact)) ?? []
  if (
    records.some(
      (tx) =>
        tx.transaction_id !== transactionId || tx.name !== transactionName,
    )
  ) {
    throw new TypeError('The Mirror Node returned a different transaction.')
  }

  const confirmed = records.find((tx) => tx.result === 'SUCCESS')
  if (confirmed) {
    return {
      status: 'confirmed',
      ...(confirmed.entity_id ? { topicId: confirmed.entity_id } : {}),
    }
  }
  return { status: pastExpiry ? 'inactive' : 'pending' }
}

async function read(url: URL) {
  const response = await fetch(url, {
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  })
  if (response.status === 404) return undefined
  if (!response.ok) throw new Error('The Testnet Mirror Node is unavailable.')
  return transactions.parse(await response.json()).transactions
}
