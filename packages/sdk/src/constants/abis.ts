import { erc20Abi } from 'viem'

import { VaneFeedAbi } from '../abis/VaneFeed.js'
import { VaneLensAbi } from '../abis/VaneLens.js'
import { VaneMarketAbi } from '../abis/VaneMarket.js'
import { VaneVaultAbi } from '../abis/VaneVault.js'
import { VaneWalletAbi } from '../abis/VaneWallet.js'
import { VaneWalletFactoryAbi } from '../abis/VaneWalletFactory.js'

/** Generated Vane ABIs and the standard ERC-20 token interface. */
export const abis = {
  market: VaneMarketAbi,
  vault: VaneVaultAbi,
  wallet: VaneWalletAbi,
  factory: VaneWalletFactoryAbi,
  feed: VaneFeedAbi,
  lens: VaneLensAbi,
  usdc: erc20Abi,
} as const
