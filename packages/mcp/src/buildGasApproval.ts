import { units } from '@vane/sdk'

import { buildApproval } from './buildApproval.js'
import { type Runtime } from './createRuntime.js'

/** Propose only the native gas shortfall reported by the shared transaction journal. */
export async function buildGasApproval(
  runtime: Runtime,
  details: unknown,
): Promise<Awaited<ReturnType<typeof buildApproval>> | undefined> {
  const { sdk, signer, owner, approval } = runtime
  if (!signer || !owner || !approval || !details || typeof details !== 'object')
    return undefined
  if (
    !('gasShortfallWei' in details) ||
    typeof details.gasShortfallWei !== 'bigint' ||
    details.gasShortfallWei <= 0n
  )
    return undefined

  const step = sdk.client.network === 'testnet' ? units.weibarsPerTinybar : 1n
  const valueWeibar = ((details.gasShortfallWei + step - 1n) / step) * step
  const call = sdk.build.transferHbar({ recipient: signer, valueWeibar })
  return buildApproval(runtime, 'Fund delegate gas', [call]).catch(
    () => undefined,
  )
}
