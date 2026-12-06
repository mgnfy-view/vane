import { type Address, getAddress, type Hex, zeroAddress } from 'viem'

import { type Action, defaultGas, fallbackGas } from '../constants/gasLimits.js'
import { type VaneClient } from '../createVaneClient.js'
import { type UnsignedCall } from '../types.js'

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
  const gas = fixedGas(client, action, extraGas)
  if (to === zeroAddress)
    throw new TypeError('Expected a nonzero target address')

  const call = { to, data, value: valueWeibar, gas, chainId: client.chain.id }
  if (client.network === 'local') return call
  const fallback =
    (fallbackGas[action] ?? gas) + (action === 'buyCover' ? extraGas : 0n)
  return {
    ...call,
    gasPolicy: { floor: gas, fallback: fallback > gas ? fallback : gas },
  }
}

/** Resolve the encoded action floor including its per-item costs and configured override. */
export function fixedGas(
  client: VaneClient,
  action: Action,
  extraGas = 0n,
): bigint {
  const floor = defaultGas[action] + extraGas
  const gas = client.gas[action] ?? floor
  if (gas <= 0n) throw new RangeError('Gas limit must be positive')

  return client.network === 'testnet' && gas < floor ? floor : gas
}

/** Size a call from its signer without dropping below its fixed gas allowance. */
export async function estimateCallGas(
  client: VaneClient,
  {
    sender,
    call,
    blockNumber,
  }: {
    sender: Address
    call: Omit<UnsignedCall, 'chainId'>
    blockNumber?: bigint
  },
): Promise<{ gas: bigint; estimate?: bigint }> {
  if (client.network === 'local') return { gas: call.gas }
  const { to, data, value } = call
  const floor = call.gasPolicy?.floor ?? call.gas
  try {
    const estimate = await client.publicClient.estimateGas({
      account: sender,
      to,
      data,
      value,
      ...(blockNumber !== undefined && { blockNumber }),
    })
    const padded = (estimate * 6n + 4n) / 5n
    return { estimate, gas: padded > floor ? padded : floor }
  } catch {
    return { gas: call.gasPolicy?.fallback ?? floor }
  }
}
