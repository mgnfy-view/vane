import { type Address, zeroAddress } from 'viem'

import {
  type ReadVaultReturnType,
  type ReadWalletReturnType,
  VaneError,
} from '@vane/sdk'

import { type Runtime } from './createRuntime.js'

/** Read the configured owner's policy wallet. */
export async function readManagedWallet({
  sdk,
  owner,
}: Runtime): Promise<ReadWalletReturnType> {
  const state = await sdk.read.wallet({ owner: requireOwner(owner) })
  if (state.wallet === zeroAddress)
    throw new VaneError('Create the owner’s policy wallet first.', {
      code: 'walletMissing',
    })
  return state
}

/** Read the configured owner's underwriting vault. */
export async function readManagedVault({
  sdk,
  owner,
}: Runtime): Promise<ReadVaultReturnType> {
  const state = await sdk.read.vault({ owner: requireOwner(owner) })
  if (state.vault === zeroAddress)
    throw new VaneError('Create the owner’s underwriting vault first.', {
      code: 'vaultMissing',
    })
  return state
}

function requireOwner(owner: Address | undefined): Address {
  if (!owner)
    throw new VaneError('Configure the owner address first.', {
      code: 'missingOwner',
    })
  return owner
}
