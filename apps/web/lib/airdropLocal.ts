import 'server-only'

import {
  type Address,
  createPublicClient,
  createTestClient,
  erc20Abi,
  getAddress,
  http,
  isAddress,
  isAddressEqual,
  maxUint256,
  parseAbi,
  toHex,
  zeroAddress,
} from 'viem'

import { resolveRpcUrl, VaneError, vaneLocal } from '@vane/sdk'

import { hederaFork } from '../../../scripts/hederaFork'

// ==================== Constants ====================

const htsAbi = parseAbi([
  'function getAccountId(address account) view returns (uint32 id, bool exists)',
])
const tokenAbi = [
  ...erc20Abi,
  ...parseAbi(['function associate() returns (bool)']),
]
const pendingFunding = new Map<string, Promise<void>>()

// ==================== Action ====================

/** Credit an address on local Anvil. Amounts are in 18-decimal ETH or 6-decimal USDC base units. */
export async function airdropLocal(parameters: {
  readonly rpcUrl: string
  readonly usdc: Address
  readonly address: Address
  readonly asset: 'eth' | 'usdc'
  readonly amount: bigint
}): Promise<void> {
  const { rpcUrl, usdc, address, asset, amount: amountBaseUnits } = parameters
  if (!isAddress(address) || isAddressEqual(address, zeroAddress))
    throw new VaneError('Enter a valid recipient address.', {
      code: 'invalidFaucetRecipient',
    })
  if (amountBaseUnits <= 0n || amountBaseUnits > maxUint256)
    throw new VaneError('Enter a positive funding amount in range.', {
      code: 'invalidFaucetAmount',
    })

  const url = localUrl(rpcUrl)
  const recipient = getAddress(address)
  // Serialize requests to the same node so simultaneous credits each read the latest balance.
  const previous = pendingFunding.get(url) ?? Promise.resolve()
  const pending = previous
    .catch(() => undefined)
    .then(async () => {
      const clients = await connect(url)
      if (asset === 'eth') {
        const current = await clients.relay.getBalance({ address: recipient })
        await clients.test.setBalance({
          address: recipient,
          value: addBalance(current, amountBaseUnits),
        })
      } else {
        await creditUsdc(clients, usdc, recipient, amountBaseUnits)
      }
    })
  pendingFunding.set(url, pending)
  try {
    await pending
  } finally {
    if (pendingFunding.get(url) === pending) pendingFunding.delete(url)
  }
}

// ==================== Internal helpers ====================

function localUrl(rpcUrl: string) {
  try {
    return resolveRpcUrl('local', rpcUrl)
  } catch {
    throw new VaneError('Funding requires a loopback Anvil RPC URL.', {
      code: 'invalidFaucetRpc',
    })
  }
}

async function connect(url: string) {
  const transport = http(url, {
    fetchOptions: { redirect: 'error' },
    timeout: 15_000,
    retryCount: 0,
  })
  const relay = createPublicClient({ chain: vaneLocal, transport })
  const [chainId, version] = await Promise.all([
    relay.getChainId(),
    relay.request({ method: 'web3_clientVersion' }),
  ])
  if (chainId !== vaneLocal.id || !/^anvil\//i.test(version))
    throw new VaneError('Funding requires local Anvil on chain 31337.', {
      code: 'invalidFaucetChain',
    })
  const test = createTestClient({ chain: vaneLocal, mode: 'anvil', transport })
  return { relay, test }
}

function addBalance(current: bigint, amountBaseUnits: bigint) {
  const next = current + amountBaseUnits
  if (next > maxUint256)
    throw new VaneError('Funding would exceed the balance limit.', {
      code: 'faucetBalanceOverflow',
    })
  return next
}

async function creditUsdc(
  { relay, test }: Awaited<ReturnType<typeof connect>>,
  usdc: Address,
  recipient: Address,
  amountUsdc: bigint,
) {
  if (!isAddressEqual(usdc, hederaFork.usdc)) throw unsupportedUsdc()

  const token = { address: hederaFork.usdc, abi: tokenAbi }
  const [symbol, decimals, [accountId], current] = await Promise.all([
    relay.readContract({ ...token, functionName: 'symbol' }),
    relay.readContract({ ...token, functionName: 'decimals' }),
    relay.readContract({
      address: hederaFork.hts,
      abi: htsAbi,
      functionName: 'getAccountId',
      args: [recipient],
    }),
    relay.readContract({
      ...token,
      functionName: 'balanceOf',
      args: [recipient],
    }),
  ]).catch((cause: unknown) => {
    throw unsupportedUsdc(cause)
  })
  if (symbol !== 'USDC' || decimals !== 6) throw unsupportedUsdc()

  // The fork's HTS emulator keys these token slots by its uint32 account ID.
  // Local-only aliases use their low 32 address bits, as in the fork's seed script.
  const suffix = toHex(accountId, { size: 28 }).slice(2)
  const balanceSlot = `0x70a08231${suffix}` as const // balanceOf(address)
  const associationSlot = `0x4d8fdd6d${suffix}` as const // isAssociated()
  const next = addBalance(current, amountUsdc)
  const value = toHex(next, { size: 32 })

  const [probe, { result: canAssociate }] = await Promise.all([
    // Confirm the emulator reads the intended slot before changing any fork state.
    relay.readContract({
      ...token,
      functionName: 'balanceOf',
      args: [recipient],
      stateOverride: [
        { address: token.address, stateDiff: [{ slot: balanceSlot, value }] },
      ],
    }),
    relay.simulateContract({
      ...token,
      functionName: 'associate',
      account: recipient,
    }),
  ]).catch((cause: unknown) => {
    throw unsupportedUsdc(cause)
  })
  if (probe !== next || !canAssociate) throw unsupportedUsdc()

  // A local association lets fresh wallets use USDC without a signer or ETH for gas.
  await test.setStorageAt({
    address: token.address,
    index: associationSlot,
    value: toHex(1n, { size: 32 }),
  })
  await test.setStorageAt({ address: token.address, index: balanceSlot, value })
}

function unsupportedUsdc(cause?: unknown) {
  return new VaneError('USDC funding requires the Vane Hedera fork.', {
    code: 'unsupportedFaucetUsdc',
    cause,
  })
}
