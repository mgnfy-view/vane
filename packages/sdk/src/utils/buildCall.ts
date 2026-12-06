import { type Address, getAddress, type Hex, zeroAddress } from 'viem'

import { type Action, defaultGas } from '../constants/gasLimits.js'
import { type VaneClient } from '../createVaneClient.js'
import { type Call, type UnsignedCall } from '../types.js'

/** Attach network and gas settings to ABI calldata. */
export function buildCall(
  client: VaneClient,
  action: Action,
  target: Address,
  data: Hex,
  extraGas = 0n,
  valueWeibar = 0n,
): UnsignedCall {
  const to = getAddress(target)
  const gas = client.gas[action] ?? defaultGas[action] + extraGas
  if (to === zeroAddress)
    throw new TypeError('Expected a nonzero target address')
  if (gas <= 0n) throw new RangeError('Gas limit must be positive')

  return { to, data, value: valueWeibar, gas, chainId: client.chain.id }
}

/** Keep the setup limit when a Testnet relay underestimates HTS work or cannot simulate it. */
export async function estimateOwnerSetupGas<T extends Call>(
  client: VaneClient,
  { owner, call }: { owner: Address; call: T },
): Promise<T> {
  if (client.network === 'local') return call
  const { to, data, value } = call
  try {
    const estimate = await client.publicClient.estimateGas({
      account: owner,
      to,
      data,
      value,
    })
    const gas = (estimate * 6n + 4n) / 5n
    return gas > call.gas ? { ...call, gas } : call
  } catch {
    return call
  }
}
