import { type Address, zeroAddress } from 'viem'
import { z } from 'zod'

import { abis, readPositions } from '@vane/sdk'

import { type Runtime } from '../createRuntime.js'
import { address, timestamp, uint128 } from '../schemas.js'
import { readPlaybookClock } from './clock.js'
import { deskSettings } from './sellerPricing.js'
import { verifiedTopic } from './verifiedTopic.js'

/** Owner-supplied expected whole millions of output tokens in one cover epoch. */
export const usageProfile = z.strictObject({
  feed: address,
  expectedUsageUnits: uint128,
})

/** Read HCS context and, separately, chain-confirmed position outcomes. */
export async function readPlaybookMemory(
  runtime: Runtime,
  withOutcomes = false,
) {
  const [context, outcomes] = await Promise.all([
    readContext(runtime),
    withOutcomes ? readOutcomes(runtime) : undefined,
  ])
  return { ...context, ...(outcomes ? { outcomes } : {}) }
}

async function readContext(runtime: Runtime) {
  const { sdk, decisionTrail } = runtime
  const decisions = []
  const reviewLessons = []
  const usageProfiles = new Map<Address, z.output<typeof usageProfile>>()
  const sellerDeskSettings = new Map<
    Address,
    { settings: z.output<typeof deskSettings> }
  >()
  let guidance: { ownerGuidance: string; expirySec: bigint } | undefined
  let guidanceSeen = false
  let auditStatus: 'chainOnly' | 'setupRequired' | 'unavailable' | 'ready' =
    'chainOnly'
  const reviewEpochs = new Set<bigint>()
  try {
    if (decisionTrail) {
      auditStatus = 'setupRequired'
      const [topic, { nowSec }, feeds] = await Promise.all([
        verifiedTopic(runtime),
        readPlaybookClock(sdk),
        sdk.read.feeds(),
      ])
      if (topic) {
        auditStatus = 'ready'
        const registered = new Set(feeds.map(({ feed }) => feed))
        const options = {
          order: 'desc',
          signal: AbortSignal.timeout(8_000),
        } as const
        const trail = decisionTrail.read(topic.topicId, options)
        for await (const {
          message,
          sequence,
          timestamp: consensusTimestamp,
        } of trail) {
          if (
            message.kind === 'profile' ||
            message.uaid !== topic.uaid ||
            message.role !== topic.role
          )
            continue
          const { kind, epoch, summary, tx, data } = message
          const entry = {
            kind,
            epoch,
            reasoning: summary,
            sequence,
            consensusTimestamp,
            ...(data ? { data } : {}),
            ...(message.ref && { ref: message.ref }),
            ...(message.errorCode && { errorCode: message.errorCode }),
            ...(tx && /^0x[\da-f]{64}$/i.test(tx) ? { tx } : {}),
          }
          if (kind === 'usage') {
            const usage = usageProfile.safeParse(data)
            if (
              usage.success &&
              registered.has(usage.data.feed) &&
              !usageProfiles.has(usage.data.feed)
            )
              usageProfiles.set(usage.data.feed, usage.data)
          } else if (kind === 'desk') {
            const desk = deskSettings.safeParse(data)
            if (
              desk.success &&
              registered.has(desk.data.feed) &&
              !sellerDeskSettings.has(desk.data.feed)
            )
              sellerDeskSettings.set(desk.data.feed, { settings: desk.data })
          } else if (kind === 'guidance') {
            const expiry = timestamp.safeParse(data?.expirySec)
            if (!guidanceSeen && expiry.success) {
              guidanceSeen = true
              if (expiry.data > nowSec)
                guidance = { ownerGuidance: summary, expirySec: expiry.data }
            }
          } else {
            if (decisions.length < 12) decisions.push(entry)
            if (
              kind === 'review' &&
              reviewLessons.length < 3 &&
              !reviewEpochs.has(epoch)
            ) {
              reviewEpochs.add(epoch)
              reviewLessons.push(entry)
            }
          }
          const settings =
            topic.role === 'buyer' ? usageProfiles : sellerDeskSettings
          if (
            decisions.length === 12 &&
            reviewLessons.length === 3 &&
            guidanceSeen &&
            settings.size === registered.size
          )
            break
        }
      }
    }
  } catch {
    auditStatus = 'unavailable'
  }
  return {
    auditStatus,
    decisions,
    reviewLessons,
    guidance,
    usageProfiles: [...usageProfiles.values()],
    sellerDeskSettings: [...sellerDeskSettings.values()],
  }
}

async function readOutcomes({ sdk, owner, role }: Runtime) {
  if (!owner) return []
  const by =
    role === 'underwriter' ? ('vault' as const) : ('beneficiary' as const)
  const managed =
    by === 'vault'
      ? (await sdk.read.vault({ owner })).vault
      : (await sdk.read.wallet({ owner })).wallet
  if (managed === zeroAddress) return []
  const { publicClient, deployment } = sdk.client
  const results = []
  const averages = new Map<string, bigint>()
  for (const position of await readPositions(sdk.client, {
    address: managed,
    by,
    limit: 12,
    lookbackDays: 90,
  })) {
    const {
      id,
      epoch,
      index: feed,
      units,
      premium,
      payout,
      settled,
      coverEndSec,
    } = position
    const key = `${epoch}:${feed}`
    let averagePriceUsdc = averages.get(key)
    if (settled && averagePriceUsdc === undefined) {
      const [, coverStart] = await publicClient.readContract({
        abi: abis.market,
        address: deployment.market,
        functionName: 'epochTimes',
        args: [epoch],
      })
      averagePriceUsdc = await publicClient.readContract({
        abi: abis.feed,
        address: feed,
        functionName: 'averagePrice',
        args: [coverStart, coverEndSec],
      })
      averages.set(key, averagePriceUsdc)
    }
    results.push({
      id,
      epoch,
      feed,
      units,
      premiumUsdc: premium,
      settled,
      coverEndSec,
      ...(settled ? { payoutUsdc: payout, averagePriceUsdc } : {}),
    })
  }
  return results
}
