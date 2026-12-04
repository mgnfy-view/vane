import {
  decodeEventLog,
  getAbiItem,
  type Hash,
  isAddressEqual,
  TransactionNotFoundError,
  type TransactionReceipt,
  TransactionReceiptNotFoundError,
} from 'viem'

import {
  agentIdentityAbi,
  agentIdentityRegistry,
  type Call,
  type Vane,
  VaneError,
} from '@vane/sdk'

type ConfirmationParameters = {
  readonly client: Vane['client']['publicClient']
  readonly owner: `0x${string}`
  readonly call: Call
  readonly agentUri: string
  readonly fromBlock: bigint
  readonly scanFromBlock?: bigint
  readonly latestBlock: bigint
  readonly agentId?: bigint
  readonly transactionHash?: Hash
}

type TransactionOutcome =
  | { status: 'confirmed'; agentId: string; transactionHash: Hash }
  | { status: 'pending'; transactionHash?: Hash }
  | { status: 'reverted' }

/** Recover a matching owner approval through its transaction or indexed registry events. */
export async function readIdentityConfirmation(
  parameters: ConfirmationParameters,
): Promise<
  | TransactionOutcome
  | { status: 'notSubmitted'; scanFromBlock?: string; searchPending: boolean }
> {
  const { transactionHash } = parameters
  const known = transactionHash
    ? await checkTransaction(parameters, transactionHash)
    : undefined
  if (
    known?.status === 'confirmed' ||
    (known?.status === 'pending' && known.transactionHash)
  )
    return known

  // A failed or dropped submission may have been replaced by a successful call.
  const search = await findRegistration(parameters)
  if (search.hash) return checkTransaction(parameters, search.hash)
  if (known && !search.searchPending) return known
  return {
    status: 'notSubmitted',
    searchPending: search.searchPending,
    ...(search.scanFromBlock ? { scanFromBlock: search.scanFromBlock } : {}),
  }
}

async function checkTransaction(
  parameters: ConfirmationParameters,
  hash: Hash,
): Promise<TransactionOutcome> {
  const { client, owner, call, agentUri, fromBlock, latestBlock, agentId } =
    parameters

  const transaction = await client
    .getTransaction({ hash })
    .catch((error: unknown) => {
      if (error instanceof TransactionNotFoundError) return undefined
      throw error
    })
  if (!transaction) return { status: 'pending' }
  if (
    !transaction.to ||
    !isAddressEqual(transaction.to, agentIdentityRegistry) ||
    !isAddressEqual(transaction.from, owner) ||
    transaction.input.toLowerCase() !== call.data.toLowerCase() ||
    transaction.value !== call.value
  )
    throw mismatch()

  const receipt = await client
    .getTransactionReceipt({ hash })
    .catch((error: unknown) => {
      if (error instanceof TransactionReceiptNotFoundError) return undefined
      throw error
    })
  if (!receipt) return { status: 'pending', transactionHash: hash }
  if (receipt.blockNumber < fromBlock) throw mismatch()
  if (receipt.blockNumber > latestBlock)
    return { status: 'pending', transactionHash: hash }
  if (receipt.status !== 'success') return { status: 'reverted' }

  for (const log of receipt.logs) {
    if (!isAddressEqual(log.address, agentIdentityRegistry)) continue
    const event = decodeIdentityEvent(log)
    if (!event) continue
    if (
      agentId === undefined &&
      event.eventName === 'Registered' &&
      isAddressEqual(event.args.owner, owner) &&
      event.args.agentURI === agentUri
    ) {
      return {
        status: 'confirmed',
        agentId: event.args.agentId.toString(),
        transactionHash: hash,
      }
    }
    if (
      agentId !== undefined &&
      event.eventName === 'URIUpdated' &&
      event.args.agentId === agentId &&
      isAddressEqual(event.args.updatedBy, owner) &&
      event.args.newURI === agentUri
    ) {
      return {
        status: 'confirmed',
        agentId: agentId.toString(),
        transactionHash: hash,
      }
    }
  }
  throw mismatch()
}

async function findRegistration({
  client,
  owner,
  fromBlock,
  scanFromBlock,
  latestBlock,
  agentId,
  agentUri,
}: {
  client: Vane['client']['publicClient']
  owner: `0x${string}`
  fromBlock: bigint
  scanFromBlock?: bigint
  latestBlock: bigint
  agentId?: bigint
  agentUri: string
}): Promise<
  | { hash: Hash }
  | { hash?: undefined; scanFromBlock?: string; searchPending: boolean }
> {
  // Recheck the latest blocks on retry because the Testnet relay indexes events asynchronously.
  const start = scanFromBlock ?? fromBlock
  if (start > latestBlock) return { searchPending: false }
  const toBlock = start + 499n < latestBlock ? start + 499n : latestBlock
  const range = {
    address: agentIdentityRegistry,
    fromBlock: start,
    toBlock,
    strict: true,
  } as const
  const hash =
    agentId === undefined
      ? (
          await client.getLogs({
            ...range,
            event: getAbiItem({ abi: agentIdentityAbi, name: 'Registered' }),
            args: { owner },
          })
        ).find((log) => log.args.agentURI === agentUri)?.transactionHash
      : (
          await client.getLogs({
            ...range,
            event: getAbiItem({ abi: agentIdentityAbi, name: 'URIUpdated' }),
            args: { agentId, updatedBy: owner },
          })
        ).find((log) => log.args.newURI === agentUri)?.transactionHash
  if (hash) return { hash }

  const next = toBlock < latestBlock ? toBlock + 1n : latestBlock - 5n
  return {
    searchPending: toBlock < latestBlock,
    ...(next > start ? { scanFromBlock: next.toString() } : {}),
  }
}

function decodeIdentityEvent({
  data,
  topics,
}: TransactionReceipt['logs'][number]) {
  try {
    return decodeEventLog({ abi: agentIdentityAbi, data, topics })
  } catch {
    return undefined
  }
}

function mismatch() {
  return new VaneError(
    'The transaction did not match this agent identity approval.',
    { code: 'identityApprovalMismatch' },
  )
}
