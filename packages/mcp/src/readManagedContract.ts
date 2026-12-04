import { zeroAddress } from 'viem'

import { VaneError } from '@vane/sdk'

import { type Runtime } from './createRuntime.js'

/** Resolve the configured owner's wallet or vault and reject an absent deployment. */
export async function readManagedContract<Kind extends 'wallet' | 'vault'>(
  { sdk, owner }: Runtime,
  kind: Kind,
): Promise<Awaited<ReturnType<Runtime['sdk']['read'][Kind]>>> {
  if (!owner)
    throw new VaneError('Configure the owner address first.', {
      code: 'missingOwner',
    })

  if (kind === 'wallet') {
    const state = await sdk.read.wallet({ owner })
    if (state.wallet === zeroAddress)
      throw new VaneError('Create the owner’s policy wallet first.', {
        code: 'walletMissing',
      })
    // The selected kind determines the SDK result type.
    return state as Awaited<ReturnType<Runtime['sdk']['read'][Kind]>>
  }

  const state = await sdk.read.vault({ owner })
  if (state.vault === zeroAddress)
    throw new VaneError('Create the owner’s underwriting vault first.', {
      code: 'vaultMissing',
    })
  // The selected kind determines the SDK result type.
  return state as Awaited<ReturnType<Runtime['sdk']['read'][Kind]>>
}
