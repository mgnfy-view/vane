import {
  createTestClient,
  erc20Abi,
  formatEther,
  formatUnits,
  getAddress,
  http,
  isAddress,
  parseUnits,
  zeroAddress,
} from 'viem'
import { z } from 'zod'

import { VaneError, vaneLocal } from '@vane/sdk'

import { airdropLocal } from '../../../lib/airdropLocal'
import {
  type LocalDevAccess,
  localDevAccess,
} from '../../../lib/localDevAccess'
import { readLocalDevEpoch } from '../../../lib/readLocalDevEpoch'
import { reportLocalPrice } from '../../../lib/reportLocalPrice'

const addressSchema = z
  .string()
  .refine((address) => isAddress(address) && address !== zeroAddress)
  .transform((address) => getAddress(address))
const amount = z
  .string()
  .max(79)
  .regex(/^\d+(?:\.\d+)?$/u)
const seconds = z
  .string()
  .regex(/^[1-9]\d{0,12}$/u)
  .transform(BigInt)
const phase = z.enum(['sale', 'cover', 'settlement'])
const actionSchema = z.union([
  z.strictObject({
    action: z.literal('airdrop'),
    asset: z.enum(['eth', 'usdc']),
    address: addressSchema,
    amount,
  }),
  z.strictObject({ action: z.literal('advance'), seconds }),
  z.strictObject({ action: z.literal('advance'), phase }),
  z.strictObject({
    action: z.literal('price'),
    feed: addressSchema,
    price: amount,
  }),
])

let writing = false

/** Read the local chain clock, feeds, and optional account balances. */
export async function GET(request: Request): Promise<Response> {
  try {
    const access = await localDevAccess(request)
    if (!access) return unavailable()

    const raw = new URL(request.url).searchParams.get('address')
    const address = addressSchema.optional().safeParse(raw ?? undefined)
    if (!address.success) return failure('Enter a valid account address.', 400)

    const { sdk } = access
    const [epoch, feeds, account] = await Promise.all([
      readLocalDevEpoch(sdk),
      sdk.read.feeds(),
      address.data ? readBalances(access, address.data) : undefined,
    ])
    return Response.json(
      {
        timestamp: epoch.timestamp.toString(),
        epoch: epoch.epoch.toString(),
        phase: epoch.phase,
        settlementOpen: epoch.settlementOpen,
        boundaries: {
          sale: epoch.boundaries.sale.toString(),
          cover: epoch.boundaries.cover.toString(),
          settlement: epoch.boundaries.settlement.toString(),
        },
        feeds: feeds.map(({ feed, provider, modelId, currentPrice }) => ({
          address: feed,
          provider,
          modelId,
          price: formatUnits(currentPrice, 6),
        })),
        ...(account ? { account } : {}),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (error) {
    return failure(
      error instanceof VaneError
        ? error.shortMessage
        : 'Could not read the local fork.',
      503,
    )
  }
}

/** Run one explicit mutation against the configured local Anvil instance. */
export async function POST(request: Request): Promise<Response> {
  try {
    const access = await localDevAccess(request)
    if (!access) return unavailable()
    if (
      request.headers.get('content-type')?.split(';')[0]?.trim() !==
      'application/json'
    )
      return failure('Send a JSON dev tool action.', 415)
    const input = actionSchema.safeParse(
      await request.json().catch(() => undefined),
    )
    if (!input.success)
      return failure('Check the address, amount, or time advance.', 400)
    if (writing)
      return failure(
        'A local action is already running. Try again shortly.',
        409,
      )

    writing = true
    try {
      const message = await mutate(access, input.data)
      return Response.json(
        { message },
        { headers: { 'Cache-Control': 'no-store' } },
      )
    } finally {
      writing = false
    }
  } catch (error) {
    return error instanceof VaneError
      ? failure(error.shortMessage, 400)
      : failure('The local fork could not complete this action.', 503)
  }
}

async function readBalances({ sdk }: LocalDevAccess, address: `0x${string}`) {
  const { publicClient, deployment } = sdk.client
  const [eth, usdc] = await Promise.all([
    publicClient.getBalance({ address }),
    publicClient.readContract({
      address: deployment.usdc,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [address],
    }),
  ])
  return { address, eth: formatEther(eth), usdc: formatUnits(usdc, 6) }
}

async function mutate(
  access: LocalDevAccess,
  input: z.output<typeof actionSchema>,
) {
  if (input.action === 'airdrop') {
    const { asset, address } = input
    const value = exactAmount(
      input.amount,
      asset === 'eth' ? vaneLocal.nativeCurrency.decimals : 6,
      256n,
    )
    await airdropLocal({
      rpcUrl: access.rpcUrl,
      usdc: access.sdk.client.deployment.usdc,
      address,
      asset,
      amount: value,
    })
    return `${input.amount} ${asset.toUpperCase()} added on Anvil.`
  }
  if (input.action === 'price') {
    await reportLocalPrice(access, {
      feed: input.feed,
      priceUsdc: exactAmount(input.price, 6, 192n),
    })
    return 'Test feed price published.'
  }

  const current = await readLocalDevEpoch(access.sdk)
  const timestamp =
    'phase' in input
      ? current.boundaries[input.phase]
      : current.timestamp + input.seconds
  // Keep the timestamp representable by the UI's JavaScript Date.
  if (timestamp > 8_640_000_000_000n)
    throw new VaneError('Enter a smaller time advance.', {
      code: 'invalidLocalTime',
    })

  const test = createTestClient({
    chain: vaneLocal,
    mode: 'anvil',
    transport: http(access.rpcUrl, {
      timeout: 10_000,
      retryCount: 0,
      fetchOptions: { redirect: 'error' },
    }),
  })
  await test.setNextBlockTimestamp({ timestamp })
  await test.mine({ blocks: 1 })
  return 'Local chain time advanced.'
}

function exactAmount(value: string, decimals: number, bits: bigint) {
  const digits = value.split('.')[1]?.length ?? 0
  if (digits <= decimals) {
    const amount = parseUnits(value, decimals)
    if (amount > 0n && amount < 2n ** bits) return amount
  }
  throw new VaneError(
    `Enter a positive amount with up to ${decimals} decimal places.`,
    { code: 'invalidLocalAmount' },
  )
}

function unavailable() {
  return failure('Dev tools are available in the local Anvil app.', 404)
}

function failure(error: string, status: number) {
  return Response.json(
    { error },
    { status, headers: { 'Cache-Control': 'no-store' } },
  )
}
