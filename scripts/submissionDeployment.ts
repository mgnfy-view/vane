import { readFile } from 'node:fs/promises'

import {
  abis,
  createVane,
  parseDeploymentManifest,
  submissionFeeds,
  verifyDeployment,
} from '@vane/sdk'

import { hederaFork } from './hederaFork.ts'

const durationSec = 2_592_000n

function printDeploymentInputs() {
  const config = [
    ['VANE_USDC', hederaFork.usdc],
    ['VANE_SALE_SECONDS', durationSec.toString()],
    ['VANE_COVER_SECONDS', durationSec.toString()],
    ['VANE_FEED_COUNT', submissionFeeds.length.toString()],
  ]
  for (const [index, feed] of submissionFeeds.entries()) {
    const prefix = `VANE_FEED_${index + 1}_`
    config.push(
      [`${prefix}PROVIDER`, feed.provider],
      [`${prefix}MODEL_ID`, feed.modelId],
      [`${prefix}PRICING_URL`, feed.pricingUrl],
      [`${prefix}PRICE`, feed.initialPriceUsdc.toString()],
    )
  }
  process.stdout.write(
    `${config.map(([key, value]) => `${key}=${value}`).join('\n')}\n`,
  )
}

async function verifySubmissionDeployment() {
  const manifest = new URL(
    '../packages/contracts/deployments/hedera-testnet.json',
    import.meta.url,
  )
  const deployment = parseDeploymentManifest(
    JSON.parse(await readFile(manifest, 'utf8')),
    'testnet',
  )
  const sdk = createVane({ network: 'testnet', deployment, pinReads: false })
  const { publicClient } = sdk.client
  const market = { address: deployment.market, abi: abis.market } as const
  const [saleSec, coverSec] = await Promise.all([
    publicClient.readContract({ ...market, functionName: 'saleDuration' }),
    publicClient.readContract({ ...market, functionName: 'coverDuration' }),
  ])
  if (saleSec !== durationSec || coverSec !== durationSec)
    throw new Error(
      `Submission requires 30-day sale and cover durations. The shared Testnet manifest has ${saleSec}s sale and ${coverSec}s cover.`,
    )

  await verifyDeployment(sdk.client)
  const feeds = await sdk.read.feeds()
  const remaining = new Set(
    submissionFeeds.map(({ provider, modelId }) => `${provider}:${modelId}`),
  )
  if (
    feeds.length !== remaining.size ||
    feeds.some(
      ({ provider, modelId }) => !remaining.delete(`${provider}:${modelId}`),
    )
  )
    throw new Error(
      'The shared Testnet market must list the four submission feeds.',
    )
  if (
    deployment.feeds &&
    (deployment.feeds.length !== feeds.length ||
      feeds.some(
        ({ feed }) =>
          !deployment.feeds?.some(
            (address) => address.toLowerCase() === feed.toLowerCase(),
          ),
      ))
  )
    throw new Error(
      'The shared Testnet manifest feed addresses differ from the market.',
    )
  process.stdout.write('Verified the shared Testnet submission deployment.\n')
}

const [mode, ...extra] = process.argv.slice(2)
if (extra.length || (mode !== undefined && mode !== '--verify'))
  throw new Error('Use node scripts/submissionDeployment.ts [--verify].')
if (mode === '--verify') await verifySubmissionDeployment()
else printDeploymentInputs()
