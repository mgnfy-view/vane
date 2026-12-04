import assert from 'node:assert/strict'

import {
  type Address,
  custom,
  decodeFunctionData,
  encodeFunctionResult,
  getAddress,
  type Hex,
} from 'viem'

import { abis } from '../src/constants/abis.js'
import { createVane } from '../src/createVane.js'

export const address = (id: number): Address =>
  getAddress(`0x${id.toString(16).padStart(40, '0')}`)
export const deployment = {
  market: address(10),
  factory: address(11),
  lens: address(12),
  usdc: address(13),
  feeds: [address(14)],
}
export const owner = address(21)
export const agent = address(22)
export const wallet = address(31)
export const vault = address(32)
export const unknown = address(33)
export const limits = {
  epochPremiumBudget: 300_000_000n,
  agentAllowance: 150_000_000n,
  defaultCoverUnits: 25n,
  maxPremiumRateBps: 2_000n,
}
export const risk = {
  maxExposure: 5_000_000n,
  minPremiumRateBps: 100n,
  maxIndexMoveBps: 200n,
}
export const expiry = 2_000_000_000n

const transport = custom(
  {
    async request({ method, params }) {
      assert.equal(method, 'eth_call')
      const [call] = params as readonly [{ to: Address; data: Hex }]
      if (getAddress(call.to) === deployment.market) {
        const decoded = decodeFunctionData({
          abi: abis.market,
          data: call.data,
        })
        const { functionName } = decoded
        if (functionName === 'isVault') {
          return encodeFunctionResult({
            abi: abis.market,
            functionName,
            result: decoded.args?.[0] === vault,
          })
        }
        if (functionName === 'isFeed')
          return encodeFunctionResult({
            abi: abis.market,
            functionName,
            result: false,
          })
      }
      if (getAddress(call.to) === deployment.factory)
        return encodeFunctionResult({
          abi: abis.factory,
          functionName: 'walletOf',
          result: wallet,
        })
      if (getAddress(call.to) === wallet)
        return encodeFunctionResult({
          abi: abis.wallet,
          functionName: 'owner',
          result: owner,
        })
      throw new Error('Unexpected test call')
    },
  },
  { retryCount: 0 },
)
export const sdk = createVane({
  network: 'testnet',
  deployment,
  transport,
})
