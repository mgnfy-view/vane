import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'

import { test } from 'vitest'

import { units } from '../src/constants/units.js'
import { decodeSignRequest } from '../src/decodeSignRequest.js'
import { encodeSignRequest } from '../src/encodeSignRequest.js'
import { type SignRequest } from '../src/signRequest.js'
import {
  agent,
  expiry,
  limits,
  owner,
  sdk,
  unknown,
  wallet,
} from './fixtures.js'

test('sign links round-trip bigint quantities and describe only the correct target and calldata', async () => {
  const create = sdk.build.createWallet({ agent, expirySec: expiry, limits })
  const hbar = sdk.build.transferHbar({
    recipient: agent,
    valueWeibar: units.parseHbar('10'),
  })
  const request: SignRequest = {
    version: 1,
    chainId: 296,
    signer: owner,
    deadline: expiry,
    label: 'Vane ✓',
    calls: [create, hbar],
  }
  const encoded = encodeSignRequest(request)
  const decoded = decodeSignRequest(encoded)
  assert.deepEqual(decoded.calls[1], {
    to: agent,
    data: '0x',
    value: units.parseHbar('10'),
    gas: hbar.gas,
  })
  assert.equal(decoded.deadline, expiry)
  assert.match(
    (await sdk.describe(create)).summary ?? '',
    /300 USDC.*150 USDC.*20%/,
  )
  assert.equal(await sdk.isKnownTarget(wallet), true)
  assert.equal(await sdk.isKnownTarget(unknown), false)
  assert.match((await sdk.describe(hbar, decoded)).summary ?? '', /10 HBAR/)
  assert.equal(
    (await sdk.describe(hbar, { ...decoded, calls: [hbar] })).summary,
    null,
  )
  assert.equal((await sdk.describe({ ...create, to: unknown })).summary, null)
  assert.equal(
    (await sdk.describe({ ...create, data: `${create.data}00` })).summary,
    null,
  )
  assert.equal((await sdk.describe({ ...create, value: 1n })).summary, null)
})

test('rejects non-testnet sign requests even when the calls carry no chain ID', () => {
  const { to, data, value, gas } = sdk.build.createWallet({
    agent,
    expirySec: expiry,
    limits,
  })
  const request: SignRequest = {
    version: 1,
    chainId: 295,
    signer: owner,
    deadline: expiry,
    label: 'Create wallet',
    calls: [{ to, data, value, gas }],
  }
  const encoded = Buffer.from(
    JSON.stringify(request, (_key, input: unknown) =>
      typeof input === 'bigint' ? input.toString() : input,
    ),
  ).toString('base64url')

  assert.throws(
    () => encodeSignRequest(request),
    /Unsupported sign request chain/,
  )
  assert.throws(
    () => decodeSignRequest(encoded),
    /Unsupported sign request chain/,
  )
})
