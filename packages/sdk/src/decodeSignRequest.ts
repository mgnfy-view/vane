import { maxSignPayloadLength, type SignRequest } from './signRequest.js'
import { parseSignRequest } from './utils/parseSignRequest.js'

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
