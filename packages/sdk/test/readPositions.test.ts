import {
  createPublicClient,
  custom,
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionResult,
  isHex,
  pad,
} from 'viem'
import { expect, test, vi } from 'vitest'

import { readPositions } from '../src/actions/read/readPositions.js'
import { abis } from '../src/constants/abis.js'
import { makeMirror } from '../src/makeMirror.js'
import { deployment, sdk, vault, wallet } from './fixtures.js'

test('reads settled positions using bounded topic-filtered Mirror windows', async () => {
  const blockEnd = 1_800_000_001
  const clock = vi.spyOn(Date, 'now').mockReturnValue((blockEnd - 1) * 1000)
  const index = deployment.feeds[0]
  if (!index) throw new Error('Missing fixture feed')
  const position = {
    beneficiary: wallet,
    vault,
    index,
    epoch: 1n,
    strike: 1n,
    ceiling: 3n,
    units: 1n,
    premium: 1n,
    payout: 2n,
    settled: true,
  }
  const topics = encodeEventTopics({
    abi: abis.market,
    eventName: 'CoverPurchased',
    args: { _positionId: 3n, _beneficiary: wallet, _vault: vault },
  })
  const calls: URL[] = []
  const mirror = makeMirror('https://mirror.example', async (url) => {
    const query = new URL(String(url))
    calls.push(query)
    const logs =
      calls.length === 1
        ? []
        : [
            {
              address: deployment.market,
              topics,
              index: 0,
              data: encodeAbiParameters(
                [{ type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }],
                [1n, 1n, 2n],
              ),
              timestamp: '1799350000.000000001',
              transaction_hash: `0x${'11'.repeat(32)}`,
            },
          ]
    return Response.json({ logs, links: { next: null } })
  })
  const publicClient = createPublicClient({
    chain: sdk.client.chain,
    transport: custom(
      {
        async request({ method, params }) {
          if (method !== 'eth_call') throw new Error('Unexpected relay method')
          const request: unknown = Array.isArray(params) ? params[0] : undefined
          if (
            !request ||
            typeof request !== 'object' ||
            !('data' in request) ||
            !isHex(request.data)
          )
            throw new Error('Missing relay calldata')
          const { functionName } = decodeFunctionData({
            abi: abis.market,
            data: request.data,
          })
          if (functionName === 'positionAt')
            return encodeFunctionResult({
              abi: abis.market,
              functionName,
              result: position,
            })
          if (functionName === 'epochTimes')
            return encodeFunctionResult({
              abi: abis.market,
              functionName,
              result: [1n, 2n, 3n, 4n],
            })
          throw new Error('Unexpected market read')
        },
      },
      { retryCount: 0 },
    ),
  })

  try {
    const result = await readPositions(
      {
        ...sdk.client,
        network: 'testnet',
        mirror,
        publicClient,
        pinReads: false,
      },
      { address: wallet, by: 'beneficiary', limit: 1, lookbackDays: 8 },
    )

    expect(result).toEqual([
      {
        ...position,
        id: 3n,
        coverEndSec: 3n,
        purchasedAt: '1799350000.000000001',
      },
    ])
    expect(
      calls.map(({ searchParams }) => searchParams.getAll('timestamp')),
    ).toEqual([
      [`gte:${blockEnd - 7 * 86_400}`, `lt:${blockEnd}`],
      [`gte:${blockEnd - 8 * 86_400}`, `lt:${blockEnd - 7 * 86_400}`],
    ])
    expect(calls[0]?.searchParams.get('topic2')).toBe(pad(wallet))
  } finally {
    clock.mockRestore()
  }
})
