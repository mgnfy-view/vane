import { isAddressEqual } from 'viem'
import { z } from 'zod'

import { VaneError } from '@vane/sdk'

import { type Runtime } from '../createRuntime.js'
import { buildGasApproval } from '../fundingApprovals.js'
import { readManagedWallet } from '../managedContracts.js'
import { buildApproval } from '../ownerApprovals.js'
import { recordAudit } from '../recordAudit.js'
import { registerTool, type ToolServer } from '../registerTool.js'
import { address, summary, uint, uint128 } from '../schemas.js'
import { type CoverSelection } from '../shared/playbookStore.js'
import { analyzeCover, purchaseLimitFit } from './buyerAnalysis.js'
import { requireBuyerDeadline, requireBuyerWindow } from './clock.js'
import { readPlaybookMemory } from './memory.js'
import { forecast } from './scenarios.js'

/** Register the shared buyer's analysis, opaque quoting, and execution tools. */
export function registerBuyerPlaybook(
  server: ToolServer,
  runtime: Runtime,
): void {
  const { sdk, playbook, sharedWrite } = runtime
  if (!playbook || !sharedWrite) return
  registerTool(server, runtime, {
    name: 'analyze_cover',
    description:
      'Compare one live offer, a distinct-vault split, a smaller purchase, and skip for the expected total monthly usage.',
    schema: z.strictObject({
      feed: address,
      epoch: uint,
      expectedUsageUnits: uint128.optional(),
      scenarios: forecast,
    }),
    access: 'setup',
    run: async ({ expectedUsageUnits, ...parameters }) => {
      const usage =
        expectedUsageUnits ??
        (await readPlaybookMemory(runtime)).usageProfiles.find(
          ({ feed }) => feed === parameters.feed,
        )?.expectedUsageUnits
      if (usage === undefined)
        throw new VaneError(
          'Supply expected total monthly usage for this feed.',
          { code: 'missingUsage' },
        )
      return analyzeCover(runtime, { ...parameters, expectedUsageUnits: usage })
    },
  })
  registerTool(server, runtime, {
    name: 'quote_cover',
    description:
      'Re-quote the exact selected candidate. Returns a private quote ID bound to this connection.',
    schema: z.strictObject({ candidateId: z.uuid() }),
    access: 'setup',
    run: async ({ candidateId }) => {
      const candidate = requireSelection(
        await playbook.get(candidateId, 'candidate'),
      )
      const { epoch, fit } = await recheck(runtime, candidate)
      const quoteId = await playbook.putQuote(candidateId, candidate)
      return {
        quoteId,
        epoch,
        expirySec: candidate.expirySec,
        orders: candidate.orders,
        limitFit: fit,
      }
    },
  })
  const selectionInput = z.strictObject({
    quoteId: z.uuid(),
    rationale: summary,
  })
  registerTool(server, runtime, {
    name: 'buy_cover',
    description:
      'Buy the exact quote. Reuse the quote ID and rationale to reconcile an existing submission.',
    schema: selectionInput,
    access: 'journaled',
    run: async ({ quoteId, rationale }) => {
      const quote = requireSelection(await playbook.get(quoteId, 'quote'))
      const order = firstOrder(quote)
      const guard = async () => {
        const { fit, cutoffSec } = await recheck(runtime, quote)
        requireFit(fit, false)
        await requireBuyerDeadline(sdk, cutoffSec, quote.expirySec)
      }
      try {
        return await sharedWrite(
          quoteId,
          'buy_cover',
          { rationale },
          async () => {
            const { fit, wallet } = await recheck(runtime, quote)
            requireFit(fit, false)
            const receipt = await sdk.write.buyCover({
              wallet,
              orders: quote.orders,
            })
            const tx = receipt.transactionHash
            return {
              status: 'confirmed',
              tx,
              audit: await recordAudit(runtime, {
                kind: 'buy',
                epoch: order.epoch,
                summary: rationale,
                ...(quote.auditData ? { data: quote.auditData } : {}),
                tx,
              }),
            }
          },
          guard,
          async (tx, success) => ({
            audit: await recordAudit(runtime, {
              kind: success ? 'buy' : 'rejected',
              epoch: order.epoch,
              summary: rationale,
              ...(success && quote.auditData ? { data: quote.auditData } : {}),
              tx,
            }),
          }),
        )
      } catch (error) {
        const reason = sdk.explain(error)
        if (reason.code === 'delegateUnfunded') {
          const approval = await buildGasApproval(
            runtime,
            reason.data,
            quote.expirySec,
          )
          if (approval)
            return {
              ...approval,
              retryQuoteId: quoteId,
              audit: await recordAudit(runtime, {
                kind: 'proposal',
                epoch: order.epoch,
                summary: rationale,
              }),
            }
        }
        if (
          [
            'confirmationPending',
            'buyerWindowClosed',
            'staleQuote',
            'requestConflict',
          ].includes(reason.code)
        )
          throw error
        return {
          status: 'rejected',
          reason: reason.code,
          audit: await recordAudit(runtime, {
            kind: 'rejected',
            epoch: order.epoch,
            summary: rationale,
            data: { code: reason.code },
          }),
        }
      }
    },
  })
  registerTool(server, runtime, {
    name: 'propose_cover',
    description:
      'Create an owner signature link only when the delegate allowance is the sole purchase limit exceeded.',
    schema: selectionInput,
    access: 'approval',
    run: async ({ quoteId, rationale }) => {
      const quote = requireSelection(await playbook.get(quoteId, 'quote'))
      const { epoch, fit, wallet } = await recheck(runtime, quote)
      requireFit(fit, true)
      const call = sdk.build.buyCover({ wallet, orders: quote.orders })
      if (!runtime.owner) throw new Error('The shared connection has no owner.')
      await sdk.client.publicClient.call({ ...call, account: runtime.owner })
      await requireBuyerWindow(sdk, epoch, quote.expirySec)
      const request = await buildApproval(
        runtime,
        'Approve cover purchase',
        [call],
        quote.expirySec,
      )
      return {
        ...request,
        audit: await recordAudit(runtime, {
          kind: 'proposal',
          epoch,
          summary: rationale,
          ...(quote.auditData ? { data: quote.auditData } : {}),
        }),
      }
    },
  })
}

function requireSelection(value: CoverSelection | undefined) {
  if (!value)
    throw new VaneError('This selection is unavailable. Analyze cover again.', {
      code: 'staleQuote',
    })
  return value
}

function firstOrder(selection: CoverSelection) {
  const [order] = selection.orders
  if (!order) throw new Error('The cover selection has no orders.')
  return order
}

async function recheck(runtime: Runtime, selection: CoverSelection) {
  const { sdk, signer } = runtime
  const { orders, expirySec, expectedUsageUnits } = selection
  const { index, epoch } = firstOrder(selection)
  const { nowSec, cutoffSec } = await requireBuyerWindow(sdk, epoch, expirySec)
  const wallet = await readManagedWallet(runtime)
  const model = wallet.feeds.find(({ feed }) => feed === index)
  const { epochPremiumBudget, agentAllowance, maxPremiumRateBps } =
    selection.premiumLimits
  if (
    wallet.wallet !== selection.wallet ||
    wallet.limits.epochPremiumBudget !== epochPremiumBudget ||
    wallet.limits.agentAllowance !== agentAllowance ||
    wallet.limits.maxPremiumRateBps !== maxPremiumRateBps
  )
    throw new VaneError(
      'Wallet premium policy changed. Analyze and quote again.',
      { code: 'staleQuote' },
    )
  if (!model || wallet.epoch !== epoch)
    throw new VaneError('The selected sale or model has changed.', {
      code: 'staleQuote',
    })
  if (
    !signer ||
    !isAddressEqual(wallet.agent, signer) ||
    wallet.agentExpiry <= nowSec
  )
    throw new VaneError('Authorize the current buyer delegate first.', {
      code: 'delegateInactive',
    })

  for (const order of orders) {
    const quote = await sdk.read.quote({ order })
    if (!quote.ok || quote.premiumUsdc !== order.maxPremium)
      throw new VaneError(
        'Offer terms or capacity changed. Analyze and quote again.',
        { code: 'staleQuote' },
      )
  }
  return {
    epoch,
    cutoffSec,
    wallet: wallet.wallet,
    fit: purchaseLimitFit(wallet, model, orders, expectedUsageUnits),
  }
}

function requireFit(
  fit: ReturnType<typeof purchaseLimitFit>,
  proposal: boolean,
) {
  const { agentAllowance, ...other } = fit
  if (Object.values(other).includes(false))
    throw new VaneError(
      'The quote exceeds a wallet limit or expected usage. Analyze cover again.',
      { code: 'purchaseLimitExceeded', data: fit },
    )
  if (proposal === agentAllowance)
    throw new VaneError(
      proposal
        ? 'The quote fits the delegate allowance. Use buy_cover.'
        : 'The quote exceeds only the delegate allowance. Use propose_cover.',
      {
        code: proposal
          ? 'proposalNotNeeded'
          : 'VaneWallet__AgentAllowanceExceeded',
      },
    )
}
