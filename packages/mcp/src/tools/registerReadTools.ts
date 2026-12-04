import { zeroAddress } from 'viem'
import { z } from 'zod'

import { readIndex, readPositions, VaneError } from '@vane/sdk'

import { buildVaultFundingApproval } from '../buildVaultFundingApproval.js'
import { type Runtime } from '../createRuntime.js'
import { registerTool, type ToolServer } from '../registerTool.js'
import { address, order, uint } from '../schemas.js'

/** Register market discovery, quotes, and owner portfolio reads. */
export function registerReadTools(server: ToolServer, runtime: Runtime): void {
  const { sdk } = runtime
  registerTool(server, runtime, {
    name: 'get_epoch',
    description:
      'Read phase, sale and cover boundaries, and any overlapping settlement window.',
    schema: z.strictObject({}),
    access: 'read',
    run: sdk.read.epoch,
  })
  registerTool(server, runtime, {
    name: 'get_feeds',
    description:
      'List registered model feeds and latest prices in USDC base units per million output tokens.',
    schema: z.strictObject({}),
    access: 'read',
    run: sdk.read.feeds,
  })
  registerTool(server, runtime, {
    name: 'get_index',
    description:
      'Read one feed and its newest price checkpoints. Reports are event-driven.',
    schema: z.strictObject({
      feed: address,
      limit: z.number().int().min(1).max(16).default(6),
    }),
    access: 'read',
    run: (parameters) => readIndex(sdk.client, parameters),
  })
  registerTool(server, runtime, {
    name: 'quote_cover',
    description:
      'List live offers and remaining exposure for a feed in the sale epoch. An exact order requires a separate quote.',
    schema: z.strictObject({ feed: address, epoch: uint.optional() }),
    access: 'read',
    run: async ({ feed, epoch }) => {
      const sale = await sdk.read.epoch()
      const selectedEpoch = epoch ?? sale.epoch
      if (sale.phase !== 1 || selectedEpoch !== sale.epoch)
        return { epoch: selectedEpoch, status: 'saleClosed', sale, groups: [] }

      const { groups, failedVaults } = await sdk.read.board({
        epoch: selectedEpoch,
      })
      return {
        epoch: selectedEpoch,
        groups: groups
          .map(({ vault, offers }) => ({
            vault,
            offers: offers.filter((offer) => offer.feed === feed && offer.live),
          }))
          .filter(({ offers }) => offers.length > 0),
        failedVaults,
      }
    },
  })
  registerTool(server, runtime, {
    name: 'quote_order',
    description:
      'Quote the premium and payout for the requested size. An underwriter can receive a collateral approval for a shortfall on their own vault.',
    schema: z.strictObject({ order }),
    access: 'read',
    run: async ({ order }) => {
      const quote = await sdk.read.quote({ order })
      if (quote.ok || quote.reason.code !== 'VaneVault__InsufficientCapacity')
        return quote
      const fundingApproval = await buildVaultFundingApproval(
        runtime,
        order,
      ).catch(() => undefined)
      return fundingApproval ? { ...quote, fundingApproval } : quote
    },
  })
  registerPortfolioTools(server, runtime)
}

function registerPortfolioTools(server: ToolServer, runtime: Runtime) {
  const { sdk } = runtime
  const ownerInput = z.strictObject({ owner: address.optional() })
  type OwnerInput = z.output<typeof ownerInput>
  function withOwner({ owner = runtime.owner }: OwnerInput) {
    if (!owner)
      throw new VaneError('Provide the owner’s EVM address.', {
        code: 'missingOwner',
      })
    return { owner }
  }

  registerTool(server, runtime, {
    name: 'get_wallet',
    description:
      'Read wallet balance, buyer agent, epoch budget and current per-feed caps and usage.',
    schema: ownerInput,
    access: 'read',
    run: (input) => sdk.read.wallet(withOwner(input)),
  })
  registerTool(server, runtime, {
    name: 'get_exposure',
    description:
      'Read vault balance, available capital, locked payouts, pricer, and per-feed exposure limits.',
    schema: ownerInput,
    access: 'read',
    run: (input) => sdk.read.vault(withOwner(input)),
  })
  registerTool(server, runtime, {
    name: 'get_position',
    description: 'Read an individual cover position and any settled payout.',
    schema: z.strictObject({ id: uint }),
    access: 'read',
    run: sdk.read.position,
  })
  registerTool(server, runtime, {
    name: 'list_positions',
    description:
      'List recent positions and payouts for a buyer wallet or underwriting vault. Recent purchases may be pending Mirror Node indexing.',
    schema: z.strictObject({
      owner: address.optional(),
      role: z.enum(['buyer', 'underwriter']).optional(),
      limit: z.number().int().min(1).max(20).default(10),
      lookbackDays: z.number().int().min(1).max(90).default(30),
    }),
    access: 'read',
    run: async ({ owner, role, limit, lookbackDays }) => {
      const input = withOwner({ ...(owner ? { owner } : {}) })
      const by =
        (role ?? runtime.role) === 'underwriter' ? 'vault' : 'beneficiary'
      const target =
        by === 'vault'
          ? (await sdk.read.vault(input)).vault
          : (await sdk.read.wallet(input)).wallet
      if (target === zeroAddress) return []
      return readPositions(sdk.client, {
        address: target,
        by,
        limit,
        lookbackDays,
      })
    },
  })
}
