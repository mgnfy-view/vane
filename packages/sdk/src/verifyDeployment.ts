import { isAddressEqual } from 'viem'

import { abis } from './constants/abis.js'
import { type VaneClient } from './createVaneClient.js'
import { VaneError } from './errors/VaneError.js'

/** Check the relay chain and the market, lens, factory, and USDC wiring before serving requests. */
export async function verifyDeployment(client: VaneClient): Promise<void> {
  const { chain, deployment, publicClient } = client
  const actualChainId = await publicClient.getChainId()
  if (actualChainId !== chain.id)
    throw new VaneError(
      `Relay chain ID ${actualChainId} does not match ${client.network} chain ${chain.id}.`,
      { code: 'wrongChain' },
    )

  const [lensMarket, lensFactory, walletImplementation, quoteToken, decimals] =
    await Promise.all([
      publicClient.readContract({
        abi: abis.lens,
        address: deployment.lens,
        functionName: 'market',
      }),
      publicClient.readContract({
        abi: abis.lens,
        address: deployment.lens,
        functionName: 'factory',
      }),
      publicClient.readContract({
        abi: abis.factory,
        address: deployment.factory,
        functionName: 'implementation',
      }),
      publicClient.readContract({
        abi: abis.market,
        address: deployment.market,
        functionName: 'usdc',
      }),
      publicClient.readContract({
        abi: abis.usdc,
        address: deployment.usdc,
        functionName: 'decimals',
      }),
    ])
  const factoryMarket = await publicClient.readContract({
    abi: abis.wallet,
    address: walletImplementation,
    functionName: 'market',
  })
  if (
    decimals !== 6 ||
    !isAddressEqual(quoteToken, deployment.usdc) ||
    !isAddressEqual(lensFactory, deployment.factory) ||
    !isAddressEqual(lensMarket, deployment.market) ||
    !isAddressEqual(factoryMarket, deployment.market)
  )
    throw new VaneError(
      'The manifest addresses do not match the deployed Vane contracts and USDC.',
      { code: 'deploymentMismatch' },
    )
}
