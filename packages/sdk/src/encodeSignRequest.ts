import { maxSignPayloadLength, type SignRequest } from './signRequest.js'
import { parseSignRequest } from './utils/parseSignRequest.js'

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
