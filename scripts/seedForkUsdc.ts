import {
  concatHex,
  createPublicClient,
  createTestClient,
  createWalletClient,
  erc20Abi,
  http,
  parseAbi,
  toFunctionSelector,
  toHex,
} from 'viem'
import { type PrivateKeyAccount } from 'viem/accounts'

import { vaneLocal } from '@vane/sdk'

import { hederaFork } from './hederaFork.ts'

const tokenAbi = [
  ...erc20Abi,
  ...parseAbi(['function associate() returns (bool)']),
]
const htsAbi = parseAbi([
  'function getAccountId(address account) view returns (uint32 id, bool exists)',
])

/** Associate a disposable owner with forked USDC and optionally seed its balance locally. */
export async function seedForkUsdc(parameters: {
  readonly rpcUrl: string
  readonly account: PrivateKeyAccount
  /** Set the balance only on the Anvil fork, in USDC base units. */
  readonly balanceUsdc?: bigint
}): Promise<void> {
  const { rpcUrl, account, balanceUsdc } = parameters
  const url = new URL(rpcUrl)
  if (url.hostname !== '127.0.0.1')
    throw new Error('Fork funding requires loopback Anvil.')

  const transport = http(rpcUrl, { timeout: 15_000, retryCount: 0 })
  const relay = createPublicClient({ chain: vaneLocal, transport })
  const wallet = createWalletClient({ chain: vaneLocal, transport, account })
  const test = createTestClient({ chain: vaneLocal, transport, mode: 'anvil' })
  if ((await relay.getChainId()) !== vaneLocal.id)
    throw new Error('Fork funding requires the local chain ID.')
  const { result, request } = await relay.simulateContract({
    account,
    abi: tokenAbi,
    address: hederaFork.usdc,
    functionName: 'associate',
  })
  if (!result)
    throw new Error('Forked USDC rejected the local token association.')
  const hash = await wallet.writeContract(request)
  const receipt = await relay.waitForTransactionReceipt({
    hash,
    timeout: 15_000,
  })
  if (receipt.status !== 'success')
    throw new Error('Forked USDC association reverted.')

  const [id, exists] = await relay.readContract({
    abi: htsAbi,
    address: hederaFork.hts,
    functionName: 'getAccountId',
    args: [account.address],
  })
  if (exists)
    throw new Error(
      'The disposable account unexpectedly exists on Hedera Testnet.',
    )
  const accountSlot = (signature: string) =>
    concatHex([toFunctionSelector(signature), toHex(id, { size: 28 })])
  // The emulator's public isAssociated() expects an upstream account. Check the bit it wrote for this local alias.
  const association = await relay.getStorageAt({
    address: hederaFork.usdc,
    slot: accountSlot('isAssociated()'),
  })
  if (association === undefined || BigInt(association) !== 1n)
    throw new Error('The fork did not record the token association.')

  if (balanceUsdc === undefined) return
  // The emulator maps balances by native account ID. Seed only the disposable owner's fork slot.
  await test.setStorageAt({
    address: hederaFork.usdc,
    index: accountSlot('balanceOf(address)'),
    value: toHex(balanceUsdc, { size: 32 }),
  })
}
