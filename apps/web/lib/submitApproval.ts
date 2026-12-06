import {
  custom,
  type Hash,
  isAddressEqual,
  isHash,
  type WalletClient,
} from 'viem'

import {
  createVane,
  type Deployment,
  decodeSignRequest,
  networks,
  type UnsignedCall,
  VaneError,
} from '@vane/sdk'

import { approvalSigningSchema } from './approvalSchema'

/** Sign one reviewed transaction and preserve the hash as soon as it is submitted. */
export async function submitApproval(parameters: {
  readonly walletClient: WalletClient
  readonly deployment: Deployment
  readonly approvalId: string
  readonly index: number
  readonly onSubmitted: (hash: Hash) => void
  readonly pendingHash?: Hash
}): Promise<Hash> {
  const {
    walletClient,
    deployment,
    approvalId,
    index,
    onSubmitted,
    pendingHash,
  } = parameters
  const signer = walletClient.account
  if (!signer) throw new Error('Connect the owner wallet first.')

  const verified = await fetch('/api/approvals', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ approvalId, signer: signer.address }),
    signal: AbortSignal.timeout(15_000),
  })
  if (!verified.ok)
    throw new Error(
      'This approval is invalid, expired, or belongs to a different wallet.',
    )
  const review = approvalSigningSchema.parse(await verified.json())
  const request = decodeSignRequest(review.payload)
  const call = request.calls[index]
  if (!call) throw new Error('This approval has no transaction at that step.')

  // Read through the wallet RPC to distinguish independent Anvil instances.
  const sdk = createVane({
    network: review.chainId === networks.local.chain.id ? 'local' : 'testnet',
    deployment,
    walletClient,
    transport: custom(walletClient),
    pinReads: false,
  })
  const relay = sdk.client.publicClient
  const [chainId, block] = await Promise.all([
    walletClient.getChainId(),
    relay.getBlock({ blockNumber: BigInt(review.checkpoint.number) }),
  ]).catch(() => {
    throw new Error(
      'The wallet could not verify the deployment network. Check its RPC settings.',
    )
  })
  if (chainId !== review.chainId || block.hash !== review.checkpoint.hash)
    throw new Error(
      'Your wallet RPC is on a different network from this deployment.',
    )
  const transaction: UnsignedCall = { ...call, chainId }
  if (pendingHash)
    return checkPending(sdk, pendingHash, transaction, signer.address)
  if (
    (await relay.getBlock({ blockTag: 'latest' })).timestamp >= request.deadline
  )
    throw new Error('This approval has expired.')
  try {
    const receipt = await sdk.write.send({
      call: transaction,
      approvedGas: true,
      onSubmitted,
    })
    return receipt.transactionHash
  } catch (error) {
    if (error instanceof VaneError) throw new Error(error.shortMessage)
    throw new Error('The wallet could not confirm this transaction.')
  }
}

async function checkPending(
  sdk: ReturnType<typeof createVane>,
  hash: Hash,
  call: UnsignedCall,
  signer: `0x${string}`,
) {
  const relay = sdk.client.publicClient
  const transaction = await relay.getTransaction({ hash }).catch(() => {
    throw new Error(
      'The previous submission is still pending. Check your wallet before retrying.',
    )
  })
  if (
    !isHash(hash) ||
    !transaction.to ||
    !isAddressEqual(transaction.to, call.to) ||
    !isAddressEqual(transaction.from, signer) ||
    transaction.input !== call.data ||
    transaction.value !== call.value
  )
    throw new Error('The previous submission did not match this approval.')
  const receipt = await relay.getTransactionReceipt({ hash }).catch(() => {
    throw new Error(
      'The previous submission is still pending. Check your wallet before retrying.',
    )
  })
  if (receipt.status !== 'success')
    throw new VaneError(
      'The previous submission reverted. You can review and retry this step.',
      { code: 'transactionReverted' },
    )
  return receipt.transactionHash
}
