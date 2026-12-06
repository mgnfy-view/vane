import { type Address, isAddressEqual, zeroAddress } from 'viem'
import { z } from 'zod'

import { abis, VaneError } from '@vane/sdk'

import { type Runtime } from '../createRuntime.js'
import { recordAudit } from '../recordAudit.js'
import { registerTool, type ToolServer } from '../registerTool.js'
import { address, summary, timestamp, uint } from '../schemas.js'
import { readPlaybookClock } from './clock.js'
import { readPlaybookMemory, usageProfile } from './memory.js'
import { deskSettings } from './sellerPricing.js'

/** Register the starting status, agent memory, and explicit audit tools. */
export function registerPlaybookTools(
  server: ToolServer,
  runtime: Runtime,
): void {
  const { owner, sdk, signer, role } = runtime
  if (!owner || !signer || !runtime.playbook || role === 'readonly') return
  registerTool(server, runtime, {
    name: 'get_status',
    description:
      'Start every playbook run here. Read chain time, role, delegate readiness, epoch boundaries, limits, and available actions.',
    schema: z.strictObject({}),
    access: 'read',
    run: async () => {
      const publicClient = sdk.client.publicClient
      const [clock, gasBalanceWei, state] = await Promise.all([
        readPlaybookClock(sdk),
        publicClient.getBalance({ address: signer }),
        role === 'buyer'
          ? sdk.read.wallet({ owner })
          : sdk.read.vault({ owner }),
      ])
      const buyer = 'wallet' in state
      const managed = buyer ? state.wallet : state.vault
      const authorized = buyer ? state.agent : state.pricer
      const expirySec = buyer ? state.agentExpiry : state.pricerExpiry
      const active =
        isAddressEqual(authorized, signer) && expirySec > clock.nowSec
      return {
        role,
        owner,
        managed,
        ...clock,
        delegate: {
          address: signer,
          authorized,
          active,
          expirySec,
          gasBalanceWei,
          ready: active && gasBalanceWei > 0n,
        },
        limits: state,
        actions: availableActions(runtime, clock, {
          active,
          managed,
          funded: gasBalanceWei > 0n,
          salesPaused: !buyer && state.salesPaused,
        }),
      }
    },
  })
  registerTool(server, runtime, {
    name: 'get_memory',
    description:
      'Read authenticated trail settings, recent decisions and the last three review lessons. Position outcomes are read separately from chain.',
    schema: z.strictObject({}),
    access: 'read',
    run: () => readPlaybookMemory(runtime, true),
  })
  registerTool(server, runtime, {
    name: 'log_decision',
    description:
      'Record a skip or one review lesson per completed epoch, or persist owner-supplied usage, guidance or seller settings on the verified public topic.',
    schema: z.strictObject({
      record: z.discriminatedUnion('kind', [
        z.strictObject({
          kind: z.literal('skip'),
          epoch: uint,
          candidateId: z.uuid().optional(),
          feed: address
            .optional()
            .describe('Model feed for a skip without an analyzed candidate.'),
          rationale: summary,
        }),
        z.strictObject({
          kind: z.literal('review'),
          epoch: uint,
          rationale: summary,
        }),
        z.strictObject({ kind: z.literal('usage'), profile: usageProfile }),
        z.strictObject({
          kind: z.literal('guidance'),
          ownerGuidance: summary,
          expirySec: timestamp.optional(),
        }),
        z.strictObject({ kind: z.literal('desk'), settings: deskSettings }),
      ]),
    }),
    access: 'setup',
    run: ({ record }) => logDecision(runtime, record),
  })
}

type LogRecord =
  | {
      kind: 'skip'
      epoch: bigint
      rationale: string
      candidateId?: string | undefined
      feed?: Address | undefined
    }
  | { kind: 'review'; epoch: bigint; rationale: string }
  | { kind: 'usage'; profile: z.output<typeof usageProfile> }
  | { kind: 'guidance'; ownerGuidance: string; expirySec?: bigint | undefined }
  | { kind: 'desk'; settings: z.output<typeof deskSettings> }

async function logDecision(runtime: Runtime, record: LogRecord) {
  const { sdk, role } = runtime
  const { sale, nowSec } = await readPlaybookClock(sdk)
  const epoch = 'epoch' in record ? record.epoch : sale.epoch
  if (record.kind === 'review' && nowSec < (await coverEnd(runtime, epoch)))
    throw new VaneError('Review the epoch after cover ends.', {
      code: 'coverStillActive',
    })
  if (record.kind === 'skip' || record.kind === 'review') {
    const candidateId = record.kind === 'skip' ? record.candidateId : undefined
    const data = candidateId
      ? await runtime.playbook?.getSkip(candidateId, epoch)
      : undefined
    if (candidateId && (!data || role !== 'buyer'))
      throw new VaneError(
        'Select a skip candidate from this epoch and connection.',
        { code: 'staleQuote' },
      )
    const feed =
      record.kind === 'skip' && !candidateId ? record.feed : undefined
    const model = feed
      ? (await sdk.read.feeds()).find((row) => isAddressEqual(row.feed, feed))
      : undefined
    if (feed && !model)
      throw new VaneError('Select a registered feed.', { code: 'unknownFeed' })
    const figures = data ?? (model && { modelId: model.modelId })
    return {
      audit: await recordAudit(runtime, {
        kind: record.kind,
        epoch,
        summary: record.rationale,
        ...(figures ? { data: figures } : {}),
      }),
    }
  }
  if (record.kind === 'guidance') {
    const expirySec = record.expirySec ?? (await coverEnd(runtime, epoch + 1n))
    if (expirySec <= nowSec)
      throw new VaneError('Choose a guidance expiry in the future.', {
        code: 'guidanceExpired',
      })
    const audit = await recordAudit(runtime, {
      kind: 'guidance',
      epoch,
      summary: record.ownerGuidance,
      data: { expirySec: expirySec.toString() },
    })
    return { expirySec, audit }
  }
  if (record.kind !== 'usage' && record.kind !== 'desk')
    throw new Error('Unknown decision record.')
  if (
    (record.kind === 'usage' && role !== 'buyer') ||
    (record.kind === 'desk' && role !== 'underwriter')
  )
    throw new VaneError('This setting belongs to a different role.', {
      code: 'wrongRole',
    })
  const settings = record.kind === 'usage' ? record.profile : record.settings
  if (!(await sdk.read.feeds()).some(({ feed }) => feed === settings.feed))
    throw new VaneError('Select a registered feed.', { code: 'unknownFeed' })
  const data: Record<string, unknown> = JSON.parse(
    JSON.stringify(settings, (_, item: unknown) =>
      typeof item === 'bigint' ? item.toString() : item,
    ),
  )
  return {
    audit: await recordAudit(runtime, {
      kind: record.kind,
      epoch,
      summary:
        record.kind === 'usage'
          ? 'Owner usage profile updated.'
          : 'Owner seller desk settings updated.',
      data,
    }),
  }
}

async function coverEnd({ sdk: { client } }: Runtime, epoch: bigint) {
  const [, , end] = await client.publicClient.readContract({
    abi: abis.market,
    address: client.deployment.market,
    functionName: 'epochTimes',
    args: [epoch],
  })
  return end
}

function availableActions(
  runtime: Runtime,
  clock: Awaited<ReturnType<typeof readPlaybookClock>>,
  {
    active,
    managed,
    funded,
    salesPaused,
  }: {
    active: boolean
    managed: string
    funded: boolean
    salesPaused: boolean
  },
) {
  const actions = [
    'get_memory',
    'get_feeds',
    'get_index',
    'log_decision',
    'list_positions',
  ]
  if (runtime.approval && active) actions.push('fund_delegate_gas')
  if (runtime.agentIdentity && active && funded)
    actions.push('setup_agent_identity')
  if (runtime.role === 'buyer') {
    actions.push('get_wallet', 'get_offers')
    if (managed === zeroAddress) return [...actions, 'setup_wallet']
    actions.push(
      'fund_wallet',
      'withdraw_wallet',
      'set_limits',
      'set_cover_caps',
      'clear_cover_caps',
      'assign_agent',
    )
    if (clock.buyerOpen) {
      actions.push('analyze_cover')
      if (active) actions.push('quote_cover', 'propose_cover')
      if (active && funded) actions.push('buy_cover')
    }
    if (active && funded) actions.push('settle_cover', 'retry_payout')
  } else {
    actions.push('get_exposure', 'get_settlement')
    if (managed === zeroAddress) return [...actions, 'create_vault']
    actions.push(
      'deposit_capital',
      'withdraw_unlocked',
      'set_risk_limits',
      'assign_pricer',
    )
    if (salesPaused) actions.push('resume_sales')
    if (clock.saleOpen) {
      actions.push('price_offers')
      if (active && funded && !salesPaused)
        actions.push('post_prices', 'pause_offer', 'refresh_quotes')
    }
    if (active && funded)
      actions.push('pause_sales', 'settle_batch', 'settle_position')
  }
  return actions
}
