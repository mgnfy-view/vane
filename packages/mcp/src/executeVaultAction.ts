import { isAddressEqual } from 'viem'

import { type UnsignedCall, VaneError } from '@vane/sdk'
import { type Decision } from '@vane/sdk/hcs'

import { type Runtime } from './createRuntime.js'
import { readManagedContract } from './readManagedContract.js'
import { recordAudit } from './recordAudit.js'

/** Execute one bounded underwriter action from its configured delegated pricer. */
export async function executeVaultAction(
  runtime: Runtime,
  decision: Pick<Decision, 'kind' | 'epoch' | 'summary'>,
  build: (
    snapshot: Awaited<ReturnType<Runtime['sdk']['read']['vault']>>,
  ) => UnsignedCall,
): Promise<unknown> {
  const { sdk, signer } = runtime
  const state = await readManagedContract(runtime, 'vault')
  if (!signer || !isAddressEqual(state.pricer, signer))
    throw new VaneError('The configured account is not this vault’s pricer.', {
      code: 'wrongPricer',
    })

  let receipt: Awaited<ReturnType<Runtime['sdk']['write']['send']>>
  try {
    receipt = await sdk.write.send({ call: build(state) })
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
  const audit = await recordAudit(runtime, { ...decision, tx })
  return {
    status: 'confirmed',
    tx,
    ...(sdk.links ? { link: sdk.links.tx(tx) } : {}),
    events: receipt.events,
    audit,
  }
}
