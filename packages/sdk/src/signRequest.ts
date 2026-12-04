import {
  type Address,
  getAddress,
  type Hex,
  isAddress,
  zeroAddress,
} from 'viem'

import { networks } from './constants/networks.js'
import { type Call } from './types.js'

/** Versioned payload authenticated by the server after encoding. */
export type SignRequest = {
  /** Payload version. */
  readonly version: 1
  /** Hedera EVM chain ID expected by the signer. */
  readonly chainId: number
  /** Expected signer address. */
  readonly signer: Address
  /** Exclusive expiry as Unix seconds. */
  readonly deadline: bigint
  /** Short title supplied by the server. */
  readonly label: string
  /** Ordered unsigned transactions. */
  readonly calls: readonly Call[]
}

/** Maximum base64url payload length in characters. */
export const maxSignPayloadLength = 96_000

/** Validate and encode a sign request as base64url. The server adds authentication. */
export function encodeSignRequest(request: SignRequest): string {
  for (const call of request.calls) {
    if ('chainId' in call && call.chainId !== request.chainId)
      throw new TypeError('Call chain does not match the sign request')
  }
  const wire = (input: SignRequest) => ({
    ...input,
    deadline: input.deadline.toString(),
    calls: input.calls.map(({ to, data, value, gas }) => ({
      to,
      data,
      value: value.toString(),
      gas: gas.toString(),
    })),
  })
  const canonical = wire(parseSignRequest(wire(request)))
  const bytes = new TextEncoder().encode(JSON.stringify(canonical))
  if (Math.ceil((bytes.length * 4) / 3) > maxSignPayloadLength)
    throw new RangeError('Sign request is too large')
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Decode a sign request. Authentication and deadline checks belong to the server. */
export function decodeSignRequest(encoded: string): SignRequest {
  if (
    encoded.length > maxSignPayloadLength ||
    !/^[A-Za-z0-9_-]+$/.test(encoded)
  )
    throw new TypeError('Invalid sign request encoding')
  const binary = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'))
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
  return parseSignRequest(
    JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
  )
}

/** Validate and normalize a parsed sign-link payload. */
function parseSignRequest(value: unknown): SignRequest {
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
