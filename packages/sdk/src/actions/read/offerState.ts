import { type Address, encodeAbiParameters, keccak256 } from 'viem'

import { abis } from '../../constants/abis.js'
import { type VaneClient } from '../../createVaneClient.js'
import { type VaneErrorType } from '../../errors/VaneError.js'

/** Registered model feed and Unix seconds to look up. */
export type ReadFeedPriceAtParameters = {
  /** Feed address. */
  readonly feed: Address
  /** Unix seconds at or after the initial observation. */
  readonly timestampSec: bigint
}

/** Effective USDC base units per million output tokens. */
export type ReadFeedPriceAtReturnType = bigint

/** Unavailable price checkpoint or relay. */
export type ReadFeedPriceAtErrorType = VaneErrorType

/** Read the index effective at a chain timestamp. @example await readFeedPriceAt(client, { feed, timestampSec }) */
export async function readFeedPriceAt(
  client: VaneClient,
  parameters: ReadFeedPriceAtParameters,
): Promise<ReadFeedPriceAtReturnType> {
  const { feed, timestampSec } = parameters
  return client.publicClient.readContract({
    abi: abis.feed,
    address: feed,
    functionName: 'priceAt',
    args: [timestampSec],
  })
}

/** Published vault offer key and the owner's current movement limit. */
export type ReadOfferStateParameters = {
  /** Registered underwriting vault. */
  readonly vault: Address
  /** Model feed address. */
  readonly feed: Address
  /** Cover epoch. */
  readonly epoch: bigint
  /** Strike in USDC base units per unit. */
  readonly strikeUsdc: bigint
  /** Ceiling in USDC base units per unit. */
  readonly ceilingUsdc: bigint
  /** Maximum index move since publication in basis points. */
  readonly maxIndexMoveBps: bigint
}

/** Onchain offer status and its movement check, independent of expiry and capacity. */
export type ReadOfferStateReturnType = {
  /** Canonical bytes32 offer ID. */
  readonly offerId: `0x${string}`
  /** Whether the pricer has left the offer active. */
  readonly active: boolean
  /** Unit premium in USDC base units. */
  readonly premiumUsdc: bigint
  /** Offer expiry in Unix seconds. */
  readonly expirySec: bigint
  /** Whether movement or too many observations require a fresh price. */
  readonly repriceRequired: boolean
}

/** Unavailable offer or relay. */
export type ReadOfferStateErrorType = VaneErrorType

/** Read an offer and mirror the vault's bounded movement test. @example await readOfferState(client, offer) */
export async function readOfferState(
  client: VaneClient,
  parameters: ReadOfferStateParameters,
): Promise<ReadOfferStateReturnType> {
  const { vault, feed, epoch, strikeUsdc, ceilingUsdc, maxIndexMoveBps } =
    parameters
  const offerId = keccak256(
    encodeAbiParameters(
      [
        { type: 'uint256' },
        { type: 'address' },
        { type: 'uint128' },
        { type: 'uint128' },
      ],
      [epoch, feed, strikeUsdc, ceilingUsdc],
    ),
  )
  const { publicClient } = client
  const block = await publicClient.getBlock({ blockTag: 'latest' })
  const selection =
    client.pinReads && block.number !== null
      ? { blockNumber: block.number }
      : { blockTag: 'latest' as const }
  const [anchor, postedAt, premiumUsdc, expirySec, active] =
    await publicClient.readContract({
      abi: abis.vault,
      address: vault,
      functionName: 'offers',
      args: [offerId],
      ...selection,
    })
  // The vault caps the history walk even if all observations fit the owner's band.
  let timestamp = postedAt
  let repriceRequired = active
  for (let i = 0; active && i <= 16; i++) {
    const [price, next] = await Promise.all([
      publicClient.readContract({
        abi: abis.feed,
        address: feed,
        functionName: 'priceAt',
        args: [timestamp],
        ...selection,
      }),
      publicClient.readContract({
        abi: abis.feed,
        address: feed,
        functionName: 'nextUpdateAfter',
        args: [timestamp],
        ...selection,
      }),
    ])
    const difference = price >= anchor ? price - anchor : anchor - price
    if (difference * 10_000n > anchor * maxIndexMoveBps) break
    if (next === 0n) {
      repriceRequired = false
      break
    }
    timestamp = next
  }
  return { offerId, active, premiumUsdc, expirySec, repriceRequired }
}
