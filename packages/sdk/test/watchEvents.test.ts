import assert from 'node:assert/strict'

import { encodeAbiParameters, encodeEventTopics, type Hex } from 'viem'
import { test } from 'vitest'

import { abis } from '../src/constants/abis.js'
import { type MirrorContractLog, makeMirror } from '../src/makeMirror.js'
import { type EventCursor, watchEvents } from '../src/watchEvents.js'
import { deployment, sdk, vault, wallet } from './fixtures.js'

test('watch follows pagination and recovers same-transaction purchases emitted by the market', async () => {
  const timestamp = '1000.000000123'
  const hash = `0x${'11'.repeat(32)}` as const
  const purchase = (index: number): MirrorContractLog => ({
    address: deployment.market,
    index,
    timestamp,
    transaction_hash: hash,
    topics: encodeEventTopics({
      abi: abis.market,
      eventName: 'CoverPurchased',
      args: { _positionId: BigInt(index), _beneficiary: wallet, _vault: vault },
    }) as Hex[],
    data: encodeAbiParameters(
      [{ type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }],
      [0n, 1n, 2n],
    ),
  })
  const bought: MirrorContractLog = {
    address: wallet,
    index: 0,
    timestamp,
    transaction_hash: hash,
    topics: encodeEventTopics({
      abi: abis.wallet,
      eventName: 'CoverBought',
      args: { _epoch: 0n },
    }) as Hex[],
    data: encodeAbiParameters(
      [{ type: 'uint256' }, { type: 'uint256' }, { type: 'bool' }],
      [2n, 2n, true],
    ),
  }
  const walletPath = `/api/v1/contracts/${wallet.toLowerCase()}/results/logs`
  let paged = false
  const controller = new AbortController()
  const mirror = makeMirror('https://mirror.example', async (input) => {
    const url = new URL(input.toString())
    if (url.pathname.endsWith(hash))
      return Response.json({ logs: [bought, purchase(1), purchase(2)] })
    if (url.pathname === walletPath) {
      if (url.searchParams.get('index') === 'gt:0') {
        paged = true
        controller.abort()
        return Response.json({ logs: [], links: { next: null } })
      }
      return Response.json({
        logs: [bought],
        links: { next: `${walletPath}?index=gt%3A0` },
      })
    }
    return Response.json({ logs: [], links: { next: null } })
  })
  const cursor: EventCursor = {}
  const events: { eventName: string; index: number }[] = []
  const unsubscribe = watchEvents(
    { ...sdk.client, network: 'testnet', mirror },
    {
      sources: { feeds: [], vaults: [], wallets: [wallet] },
      from: '1000',
      cursor,
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(1_000)]),
      onEvent: (event) => {
        events.push(event)
      },
    },
  )
  await unsubscribe.done

  assert.deepEqual(
    events.map(({ eventName, index }) => [eventName, index]),
    [
      ['CoverBought', 0],
      ['CoverPurchased', 1],
      ['CoverPurchased', 2],
    ],
  )
  assert.equal(paged, true)
  assert.deepEqual(
    Object.values(cursor).map((entry) => entry.timestamp),
    [timestamp],
  )
})
