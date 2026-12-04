import { readFileSync } from 'node:fs'

import {
  type Address,
  getAddress,
  type Hash,
  isAddress,
  parseEventLogs,
  zeroAddress,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { z } from 'zod'

import { abis, createVane, type Vane, type VaneEvent } from '@vane/sdk'

const evmAddress = z
  .custom<Address>((value) => typeof value === 'string' && isAddress(value))
  .transform((address) => getAddress(address))
const envSchema = z.object({
  VANE_DEPLOYMENT_FILE: z.string().min(1),
  VANE_AGENT_KEY: z.custom<`0x${string}`>(
    (value) => typeof value === 'string' && /^0x[0-9a-f]{64}$/i.test(value),
  ),
  VANE_WALLET_OWNER: evmAddress,
  VANE_VAULT_OWNER: evmAddress,
  VANE_RPC_URL: z.url().optional(),
  VANE_MIRROR_URL: z.url().optional(),
})
const deploymentSchema = z.object({
  market: evmAddress,
  factory: evmAddress,
  lens: evmAddress,
  usdc: evmAddress,
  feeds: z.array(evmAddress).optional(),
  registryTopic: z
    .string()
    .regex(/^\d+\.\d+\.\d+$/)
    .optional(),
})

function readConfig() {
  const env = envSchema.safeParse(process.env)
  if (!env.success) {
    const fields = env.error.issues.map(({ path }) => path.join('.')).join(', ')
    throw new Error(`Set valid testnet smoke configuration for ${fields}.`)
  }

  const {
    VANE_DEPLOYMENT_FILE: deploymentFile,
    VANE_AGENT_KEY: agentKey,
    VANE_WALLET_OWNER: buyer,
    VANE_VAULT_OWNER: seller,
    VANE_RPC_URL: rpcUrl,
    VANE_MIRROR_URL: mirrorUrl,
  } = env.data
  const { feeds, registryTopic, ...addresses } = deploymentSchema.parse(
    JSON.parse(readFileSync(deploymentFile, 'utf8')),
  )
  const account = privateKeyToAccount(agentKey)

  return {
    buyer,
    seller,
    agent: account.address,
    sdk: createVane({
      network: 'testnet',
      deployment: {
        ...addresses,
        ...(feeds ? { feeds } : {}),
        ...(registryTopic ? { registryTopic } : {}),
      },
      account,
      ...(rpcUrl ? { rpcUrl } : {}),
      ...(mirrorUrl ? { mirrorUrl } : {}),
    }),
  }
}

async function preparePurchase(
  sdk: Vane,
  buyer: Address,
  seller: Address,
  agent: Address,
) {
  const [epoch, feeds, wallet, vault, sources] = await Promise.all([
    sdk.read.epoch(),
    sdk.read.feeds(),
    sdk.read.wallet({ owner: buyer }),
    sdk.read.vault({ owner: seller }),
    sdk.events.discover({ walletOwners: [buyer] }),
  ])
  if (
    epoch.phase !== 1 ||
    wallet.wallet === zeroAddress ||
    vault.vault === zeroAddress ||
    wallet.agent.toLowerCase() !== agent.toLowerCase()
  ) {
    throw new Error(
      'A sale, an authorized agent wallet, and a registered vault are required.',
    )
  }

  const [board, offers] = await Promise.all([
    sdk.read.board({ epoch: epoch.epoch }),
    sdk.read.vaultOffers({ vault: vault.vault, epoch: epoch.epoch }),
  ])
  const offer = offers.find(({ live }) => live)
  if (!offer) throw new Error('No live offer found on the specified vault.')

  const terms = {
    vault: vault.vault,
    index: offer.feed,
    epoch: epoch.epoch,
    strike: offer.strike,
    ceiling: offer.ceiling,
    units: 1n,
    maxPremium: offer.premiumPerUnit,
  }
  const quote = await sdk.read.quote({ order: terms })
  if (!quote.ok) throw new Error(quote.reason.sentence)

  return {
    order: { ...terms, maxPremium: quote.premiumUsdc },
    wallet: wallet.wallet,
    epoch: epoch.epoch,
    feeds,
    board,
    sources,
  }
}

async function main() {
  const { sdk, buyer, seller, agent } = readConfig()
  const { order, wallet, epoch, feeds, board, sources } = await preparePurchase(
    sdk,
    buyer,
    seller,
    agent,
  )
  const observed: VaneEvent[] = []
  let hash: Hash | undefined
  const purchaseSeen = (name: string) =>
    observed.some(
      (event) => event.transactionHash === hash && event.eventName === name,
    )
  const complete = () =>
    purchaseSeen('CoverBought') && purchaseSeen('CoverPurchased')

  const unsubscribe = sdk.events.watch({
    sources,
    signal: AbortSignal.timeout(90_000),
    onError: (error) => console.error(String(error)),
    onEvent: (event) => {
      if (
        event.eventName === 'CoverBought' ||
        event.eventName === 'CoverPurchased'
      )
        observed.push(event)
      if (complete()) unsubscribe()
    },
  })
  // Supervise the watcher while the wallet submission is still in flight.
  const watcherOutcome = unsubscribe.done.then(
    () => ({ ok: true }) as const,
    (error: unknown) => ({ ok: false, error }) as const,
  )

  try {
    const receipt = await sdk.write.buyCover({ wallet, orders: [order] })
    hash = receipt.transactionHash
    const purchase = parseEventLogs({
      logs: receipt.logs,
      abi: abis.market,
      eventName: 'CoverPurchased',
    }).find((log) => getAddress(log.address) === sdk.client.deployment.market)
    if (!purchase)
      throw new Error(`Missing CoverPurchased in ${sdk.links.tx(hash)}.`)

    const position = await sdk.read.position({ id: purchase.args._positionId })
    if (getAddress(position.beneficiary) !== getAddress(wallet))
      throw new Error('Position beneficiary mismatch.')
    if (complete()) unsubscribe()

    const outcome = await watcherOutcome
    if (!outcome.ok) throw outcome.error
    if (!complete())
      throw new Error(
        `Mirror watcher did not see both purchase events for ${sdk.links.tx(hash)}.`,
      )

    console.log(
      `Epoch ${epoch}, ${feeds.length} feeds, ${board.groups.length} vaults, ${board.failedVaults.length} failed board reads`,
    )
    console.log(
      `Bought position ${purchase.args._positionId}. ${sdk.links.tx(hash)}`,
    )
  } finally {
    unsubscribe()
    await watcherOutcome
  }
}

await main()
