// Read-only rehearsal. The SDK has no wallet client, managed signer or key.
import { readFile } from 'node:fs/promises'

import { type Address } from 'viem'

import {
  createVane,
  estimateCallGas,
  parseDeploymentManifest,
  type UnsignedCall,
} from '@vane/sdk'

const manifest = new URL(
  '../packages/contracts/deployments/hedera-testnet.json',
  import.meta.url,
)
const deployment = parseDeploymentManifest(
  JSON.parse(await readFile(manifest, 'utf8')),
  'testnet',
)
const sdk = createVane({ network: 'testnet', deployment, pinReads: false })
const client = sdk.client.publicClient
const blockNumber = await client.getBlockNumber()
const kitefinOwner = '0xB152847fED09074Ec97bB80422620790274779Eb'
const squallOwner = '0xA1C5fDFB33ACBCC5B4f6aA586CC7aa8A129F6Ba7'
const owners = [
  squallOwner,
  '0xA265E13F99D81A93b362D2C0Fa5C050554CC5F2d',
  '0xA356894524E86B2Dd7B816b30461B1a1970c352b',
] as const
const wallet = await sdk.read.wallet({ owner: kitefinOwner })
const { epoch } = await sdk.read.epoch()
const rows: {
  action: string
  old: string
  estimate: string
  current: string
}[] = []
async function simulate(sender: Address, call: UnsignedCall, gas: bigint) {
  const { to, data, value } = call
  try {
    await client.call({ account: sender, to, data, value, gas, blockNumber })
    return 'PASS'
  } catch (error) {
    return `FAIL ${sdk.explain(error).code}`
  }
}
async function check(
  action: string,
  sender: Address,
  call: UnsignedCall,
  oldGas: bigint,
) {
  const { estimate, gas } = await estimateCallGas(sdk.client, {
    sender,
    call,
    blockNumber,
  })
  const old = await simulate(sender, call, oldGas)
  const current = await simulate(sender, call, gas)
  rows.push({
    action,
    old: `${oldGas} ${old}`,
    estimate: estimate?.toString() ?? 'unavailable',
    current: `${gas} ${current}`,
  })
  if (current !== 'PASS') process.exitCode = 1
}
for (const owner of owners) {
  const { vault, pricer, feeds } = await sdk.read.vault({ owner })
  const offers = await sdk.read.vaultOffers({ vault, epoch })
  // Kitefin's published intent: ten Opus units at strike 24, ceiling 48, premium 5.743560 total.
  const offer =
    owner === squallOwner
      ? offers.find(
          (o) =>
            o.feed.toLowerCase() === deployment.feeds?.[0]?.toLowerCase() &&
            o.strike === 24_000_000n &&
            o.ceiling === 48_000_000n,
        )
      : offers.find((o) => o.live)
  if (!offer) throw new Error(`Missing fixture offer for ${vault}`)
  const { feed, strike, ceiling, validUntil, premiumPerUnit } = offer
  const risk = feeds.find((f) => f.feed === feed)
  if (!risk) throw new Error(`Missing risk limits for ${vault}`)
  const terms = { vault, epoch, feed, strikeUsdc: strike, ceilingUsdc: ceiling }
  if (owner === squallOwner) {
    await check(
      'buyCover Kitefin/Squall',
      wallet.agent,
      sdk.build.buyCover({
        wallet: wallet.wallet,
        orders: [
          {
            vault,
            index: feed,
            epoch,
            strike,
            ceiling,
            units: 10n,
            maxPremium: 5_743_560n,
          },
        ],
      }),
      900_000n,
    )
    await check(
      'withdrawUnlocked Squall',
      owner,
      sdk.build.withdrawUnlocked({ vault, amountUsdc: 1_000_000n }),
      250_000n,
    )
  }
  const label = vault.slice(0, 8)
  await check(
    `postPrice ${label}`,
    pricer,
    sdk.build.postPrice({
      ...terms,
      expirySec: validUntil,
      premiumUsdc: premiumPerUnit,
    }),
    550_000n,
  )
  await check(
    `pauseOffer ${label}`,
    pricer,
    sdk.build.pauseOffer(terms),
    125_000n,
  )
  await check(
    `setRiskLimits ${label}`,
    owner,
    sdk.build.setRiskLimits({ vault, feed, limits: risk.limits }),
    180_000n,
  )
}
await check(
  'setLimits Kitefin',
  kitefinOwner,
  sdk.build.setLimits({ wallet: wallet.wallet, limits: wallet.limits }),
  125_000n,
)
await check(
  'withdraw Kitefin',
  kitefinOwner,
  sdk.build.withdraw({ wallet: wallet.wallet, amountUsdc: 1_000_000n }),
  200_000n,
)
await check(
  'transferUsdc to Kitefin',
  kitefinOwner,
  sdk.build.transferUsdc({ recipient: wallet.wallet, amountUsdc: 1_000_000n }),
  200_000n,
)
console.log(
  `Hedera Testnet block ${blockNumber}, epoch ${epoch}. eth_call only.`,
)
console.table(rows)
