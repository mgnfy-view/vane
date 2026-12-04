import {
  type Address,
  getAddress,
  type Hex,
  isAddress,
  zeroAddress,
} from 'viem'

import { networks } from '../constants/networks.js'
import { type SignRequest } from '../signRequest.js'
import { type Call } from '../types.js'

/** Validate and normalize a parsed sign-link payload. */
export function parseSignRequest(value: unknown): SignRequest {
  const input = record(value)
  if (input.version !== 1)
    throw new TypeError('Unsupported sign request version')
  const network = chainId(input.chainId)
  if (typeof input.label !== 'string' || input.label.length > 256)
    throw new TypeError('Invalid sign request label')
  if (
    !Array.isArray(input.calls) ||
    input.calls.length < 1 ||
    input.calls.length > maxCalls
  )
    throw new RangeError('Invalid sign request call count')
  const deadline = uint(input.deadline)
  if (deadline === 0n)
    throw new RangeError('Sign request deadline must be positive')
  const calls = input.calls.map((value: unknown): Call => {
    const call = record(value)
    if (
      typeof call.data !== 'string' ||
      !/^0x(?:[0-9a-fA-F]{2})*$/.test(call.data)
    )
      throw new TypeError('Invalid sign request calldata')
    const gas = uint(call.gas)
    if (gas === 0n) throw new RangeError('Sign request gas must be positive')
    return {
      to: address(call.to),
      // The regex admits only even-length 0x-prefixed hexadecimal data.
      data: call.data.toLowerCase() as Hex,
      value: uint(call.value),
      gas,
    }
  })
  return {
    version: 1,
    chainId: network,
    signer: address(input.signer),
    deadline,
    label: input.label,
    calls,
  }
}

const maxCalls = 36
const maxUint256 = (1n << 256n) - 1n

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new TypeError('Expected a sign request object')
  // The guard admits only non-array objects whose string properties are unknown.
  return value as Record<string, unknown>
}

function address(value: unknown): Address {
  if (typeof value !== 'string' || !isAddress(value) || value === zeroAddress)
    throw new TypeError('Invalid sign request address')
  return getAddress(value)
}

function uint(value: unknown): bigint {
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,77})$/.test(value))
    throw new TypeError('Invalid sign request quantity')
  const number = BigInt(value)
  if (number > maxUint256)
    throw new RangeError('Sign request quantity exceeds uint256')
  return number
}

function chainId(value: unknown): number {
  if (value !== networks.testnet.chain.id && value !== networks.local.chain.id)
    throw new TypeError('Unsupported sign request chain')
  return value
}
