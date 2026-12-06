import { isAddressEqual } from 'viem'

import { type UnsignedCall, VaneError } from '@vane/sdk'
import { type Decision } from '@vane/sdk/hcs'

import { type Runtime } from './createRuntime.js'
import { readManagedVault } from './managedContracts.js'
import { executeAuditedTrade } from './tradeAudit.js'
import { recordAudit } from './recordAudit.js'

/** Execute one bounded underwriter action from its configured delegated pricer. */
export async function executeVaultAction(
  runtime: Runtime,
  decision: Pick<Decision, 'kind' | 'epoch' | 'summary' | 'data'> & {
    requestId?: string
  },
  build: (
    snapshot: Awaited<ReturnType<Runtime['sdk']['read']['vault']>>,
  ) => UnsignedCall | Promise<UnsignedCall>,
  onConfirmed?: () => Promise<void>,
): Promise<unknown> {
  const { sdk, signer } = runtime
  const state = await readManagedVault(runtime)
  if (!signer || !isAddressEqual(state.pricer, signer))
    throw new VaneError('The configured account is not this vault’s pricer.', {
      code: 'wrongPricer',
    })

  if (decision.kind === 'reprice') {
    const { receipt, audit } = await executeAuditedTrade(
      runtime,
      { ...decision, kind: 'reprice' },
      async () => sdk.write.send({ call: await build(state) }),
    )
    await onConfirmed?.().catch(() => undefined)
    const tx = receipt.transactionHash
    return {
      status: 'confirmed',
      tx,
      audit,
      ...(sdk.links && { link: sdk.links.tx(tx) }),
      ...(!runtime.playbook && { events: receipt.events }),
    }
  }

  let receipt: Awaited<ReturnType<Runtime['sdk']['write']['send']>>
  try {
    receipt = await sdk.write.send({ call: await build(state) })
  } catch (error) {
    const { code } = sdk.explain(error)
    if (code !== 'confirmationPending')
      await recordAudit(runtime, {
        ...decision,
        kind: 'rejected',
        data: { code },
      })
    throw error
  }

  const tx = receipt.transactionHash
  const [audit] = await Promise.all([
    recordAudit(runtime, { ...decision, tx }),
    onConfirmed?.().catch(() => undefined),
  ])
  return {
    status: 'confirmed',
    tx,
    ...(sdk.links ? { link: sdk.links.tx(tx) } : {}),
    ...(runtime.playbook ? {} : { events: receipt.events }),
    audit,
  }
}
