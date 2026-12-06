import { type Address, isAddressEqual, zeroAddress } from 'viem'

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

export function requireOwner(owner: Address | undefined): Address {
  if (!owner)
    throw new VaneError('Configure the owner address first.', {
      code: 'missingOwner',
    })
  return owner
}

/** Verify the current connection still holds its role-specific on-chain grant. */
export async function authorizeDelegate(runtime: Runtime) {
  const { signer, sdk } = runtime
  const now = (await sdk.client.publicClient.getBlock({ blockTag: 'latest' }))
    .timestamp
  const grant = await readAuthorizedDelegate(runtime)
  if (!signer || !isAddressEqual(grant.delegate, signer) || grant.expiry <= now)
    throw new VaneError(
      'Authorize the current delegate from the owner wallet before writing.',
      {
        code: 'delegateInactive',
      },
    )
  return grant
}

/** Read the owner’s delegate for the configured wallet or vault. */
export async function readAuthorizedDelegate(runtime: Runtime) {
  if (runtime.role === 'buyer') {
    const { wallet, agent, agentExpiry } = await readManagedWallet(runtime)
    return { address: wallet, delegate: agent, expiry: agentExpiry }
  }
  const { vault, pricer, pricerExpiry } = await readManagedVault(runtime)
  return { address: vault, delegate: pricer, expiry: pricerExpiry }
}
