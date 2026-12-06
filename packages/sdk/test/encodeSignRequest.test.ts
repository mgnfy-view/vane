import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'

import { expect, test, vi } from 'vitest'

import { estimateCallGas } from '../src/utils/buildCall.js'
import { units } from '../src/constants/units.js'
import { createVane } from '../src/createVane.js'
import {
  decodeSignRequest,
  encodeSignRequest,
  type SignRequest,
} from '../src/signRequest.js'
import {
  agent,
  deployment,
  expiry,
  limits,
  owner,
  sdk,
  unknown,
  wallet,
} from './fixtures.js'

test('sign links round-trip bigint quantities and describe only the correct target and calldata', async () => {
  const create = sdk.build.createWallet({ agent, expirySec: expiry, limits })
  const hbar = await sdk.build.transferHbar({
    sender: owner,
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

test('estimates Testnet gas from the funding owner before encoding the transfer', async () => {
  const estimate = vi
    .spyOn(sdk.client.publicClient, 'estimateGas')
    .mockResolvedValueOnce(900_001n)
  try {
    const valueWeibar = units.parseHbar('1')
    const call = await sdk.build.transferHbar({
      sender: owner,
      recipient: agent,
      valueWeibar,
    })
    expect(estimate).toHaveBeenCalledWith({
      account: owner,
      to: agent,
      data: '0x',
      value: valueWeibar,
    })
    expect(call.gas).toBe(1_080_002n)
  } finally {
    estimate.mockRestore()
  }
})

test('falls back to account-creation gas when the Testnet relay cannot estimate', async () => {
  const estimate = vi
    .spyOn(sdk.client.publicClient, 'estimateGas')
    .mockRejectedValueOnce(new Error('Relay unavailable'))
  try {
    const call = await sdk.build.transferHbar({
      sender: owner,
      recipient: agent,
      valueWeibar: units.parseHbar('1'),
    })
    expect(estimate).toHaveBeenCalledOnce()
    expect(call.gas).toBe(800_000n)
    estimate.mockResolvedValueOnce(21_000n)
    expect(await estimateCallGas(sdk.client, { sender: owner, call })).toEqual({
      estimate: 21_000n,
      gas: 30_000n,
    })
  } finally {
    estimate.mockRestore()
  }
})

test('describes Anvil gas as HBAR at full local precision', async () => {
  const local = createVane({ network: 'local', deployment })
  const transfer = await local.build.transferHbar({
    sender: owner,
    recipient: deployment.factory,
    valueWeibar: 1n,
  })

  assert.equal(transfer.gas, 30_000n)
  assert.equal(local.client.chain.nativeCurrency.symbol, 'HBAR')
  assert.equal(
    (await local.describe(transfer)).summary,
    `Send 0.000000000000000001 HBAR to ${deployment.factory}.`,
  )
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
