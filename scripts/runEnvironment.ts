import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  type Address,
  createPublicClient,
  createTestClient,
  type Hex,
  http,
  parseEther,
} from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'

import {
  createVane,
  networks,
  parseDeploymentManifest,
  resolveRpcUrl,
  VaneError,
  verifyDeployment,
} from '@vane/sdk'

import { connectMcp } from './connectMcp.ts'
import { hederaFork } from './hederaFork.ts'
import { type RoleConfig, readProfile } from './readProfile.ts'
import { reservePorts } from './reservePorts.ts'
import { seedForkUsdc } from './seedForkUsdc.ts'
import { type LocalFixture, seedLocal } from './seedLocal.ts'
import { smokeLocal } from './smokeLocal.ts'
import { smokeShared } from './smokeShared.ts'
import { startHederaFork } from './startHederaFork.ts'
import { type Service, supervise } from './supervise.ts'
import { waitReady } from './waitReady.ts'

const root = fileURLToPath(new URL('../', import.meta.url))
const contracts = join(root, 'packages/contracts')
const web = join(root, 'apps/web')
const host = '127.0.0.1'

async function main() {
  const [network, flag] = process.argv.slice(2)
  if (
    (network !== 'local' && network !== 'testnet') ||
    (network === 'testnet' && flag !== undefined && flag !== '--smoke') ||
    (flag &&
      flag !== '--smoke' &&
      flag !== '--shared' &&
      flag !== '--shared-smoke')
  )
    throw new Error(
      'Use the workspace dev or smoke command for local Anvil or Testnet.',
    )
  const isSharedSmoke = flag === '--shared-smoke'
  const isSmoke = flag === '--smoke' || isSharedSmoke
  const isShared =
    isSharedSmoke ||
    (!isSmoke && (network === 'testnet' || flag === '--shared'))
  const profile = await readProfile({ root, network })
  const options = profile.options
  const databaseUrl =
    options.DATABASE_URL ??
    (network === 'local'
      ? 'postgresql://vane:vane@127.0.0.1:5432/vane'
      : undefined)
  const signerKey =
    options.VANE_SIGNER_MASTER_KEY ??
    (network === 'local' ? randomBytes(32).toString('hex') : undefined)
  if (isShared && (!databaseUrl || !signerKey)) {
    throw new Error(
      'Set DATABASE_URL and VANE_SIGNER_MASTER_KEY in .env.testnet.',
    )
  }

  const ports = await reservePorts(activePorts(profile, isShared), isSmoke)
  const portFor = (name: string) => {
    const port = ports[name]
    assert(port, `No port assigned to ${name}`)
    return port
  }
  const supervisor = supervise()
  const { signal, launch } = supervisor
  const scratch = await mkdtemp(join(tmpdir(), `vane-${network}-`))
  const instance = randomBytes(8).toString('hex')
  const tsconfig = join(web, `.vane-${instance}.tsconfig.json`)
  const services: Service[] = []
  const credentials = join(scratch, 'connections.json')
  let fork: Awaited<ReturnType<typeof startHederaFork>> | undefined

  try {
    let fixture: LocalFixture | undefined
    let deploymentPath: string
    let rpcUrl: string
    let mirrorUrl: string | undefined
    let viewOwner: string | undefined
    let secret = randomBytes(32).toString('base64url')
    const roles: {
      name: 'readonly' | 'buyer' | 'underwriter'
      config?: RoleConfig
      port: number
    }[] = []

    if (profile.network === 'local') {
      const remappings = await readFile(
        join(contracts, 'remappings.txt'),
        'utf8',
      )
      const dependency = /^hedera-forking\/=(.+)$/m.exec(remappings)?.[1]
      assert(
        dependency,
        'Install the locked Soldeer dependencies before starting the fork.',
      )
      const build = launch(
        'Foundry build',
        'forge',
        [
          'build',
          '--offline',
          '--skip',
          'test',
          '--no-lint',
          'src',
          'script',
          join(dependency, 'contracts/HtsSystemContract.sol'),
        ],
        contracts,
      )
      const error = await build.exited
      if (error) throw new Error(error)
      const artifact = join(
        contracts,
        'out/HtsSystemContract.sol/HtsSystemContract.json',
      )
      const { deployedBytecode } = JSON.parse(
        await readFile(artifact, 'utf8'),
      ) as {
        deployedBytecode: { object: Hex }
      }
      fork = await startHederaFork({
        htsCode: deployedBytecode.object,
        rpcUrl: profile.options.HEDERA_FORK_RPC_URL ?? hederaFork.rpcUrl,
        mirrorUrl:
          profile.options.HEDERA_FORK_MIRROR_URL ?? hederaFork.mirrorUrl,
      })
      const rpcPort = portFor('VANE_LOCAL_RPC_PORT')
      rpcUrl = origin(rpcPort)
      const chain = networks.local.chain
      const anvil = launch(
        'Anvil',
        'anvil',
        [
          '--host',
          host,
          '--port',
          String(rpcPort),
          '--chain-id',
          String(chain.id),
          '--hardfork',
          'prague',
          '--fork-url',
          fork.url,
          '--fork-block-number',
          String(hederaFork.block),
          '--fork-state-by-number',
          '--no-storage-caching',
          '--no-fork-node-info',
          '--accounts',
          '0',
          '--quiet',
        ],
        contracts,
      )
      services.push(anvil)
      const relay = createPublicClient({
        chain,
        transport: http(rpcUrl, { timeout: 1_000, retryCount: 0 }),
      })
      await waitReady({
        name: 'Anvil',
        service: anvil,
        signal,
        probe: async () => (await relay.getChainId()) === chain.id,
      })
      fixture = await seedLocal({ contracts, rpcUrl })
      deploymentPath = join(scratch, 'deployment.json')
      await writePrivate(deploymentPath, fixture.deployment)
      viewOwner = fixture.buyer.owner.address
      for (const name of isShared ? [] : (['buyer', 'underwriter'] as const)) {
        const { owner, agentKey } = fixture[name]
        roles.push({
          name,
          config: { VANE_OWNER: owner.address, VANE_AGENT_KEY: agentKey },
          port: portFor(rolePort(name)),
        })
      }
    } else {
      const deployment = await readTestnetManifest(profile.deploymentFile)
      rpcUrl = resolveRpcUrl(network, profile.options.VANE_RPC_URL)
      const preflight = createVane({
        network,
        deployment,
        rpcUrl,
        ...(profile.options.VANE_MIRROR_URL
          ? { mirrorUrl: profile.options.VANE_MIRROR_URL }
          : {}),
        pinReads: false,
      })
      await verifyDeployment(preflight.client)
      deploymentPath = join(scratch, 'deployment.json')
      await writePrivate(deploymentPath, deployment)
      mirrorUrl = profile.options.VANE_MIRROR_URL
      viewOwner = profile.options.VANE_VIEW_OWNER
      secret = profile.options.VANE_SIGN_SECRET ?? secret
      if (!isShared)
        roles.push({ name: 'readonly', port: portFor('VANE_READONLY_PORT') })
    }

    const webPort = portFor('VANE_WEB_PORT')
    const webUrl = origin(webPort)
    const common = {
      VANE_ENV: network,
      VANE_RPC_URL: rpcUrl,
      VANE_DEPLOYMENT_FILE: deploymentPath,
    }
    await copyFile(join(web, 'tsconfig.json'), tsconfig)
    const webService = launch(
      'Vane app',
      'pnpm',
      ['exec', 'next', 'dev', '--hostname', host, '--port', String(webPort)],
      web,
      {
        ...common,
        VANE_DEV_INSTANCE: instance,
        NEXT_TELEMETRY_DISABLED: '1',
        VANE_MIRROR_URL: mirrorUrl ?? '',
        VANE_VIEW_OWNER: viewOwner ?? '',
        VANE_SIGN_SECRET: secret,
      },
    )
    services.push(webService)
    const endpoints = roles.map(({ name, config, port }) => {
      const token = randomBytes(32).toString('base64url')
      const url = `${origin(port)}/mcp`
      const service = launch(
        `${name} MCP`,
        process.execPath,
        ['packages/mcp/dist/src/index.js'],
        root,
        {
          ...common,
          ...config,
          VANE_ROLE: name,
          VANE_TRANSPORT: 'http',
          VANE_HTTP_HOST: host,
          VANE_HTTP_PORT: String(port),
          VANE_HTTP_TOKEN: token,
          ...(mirrorUrl ? { VANE_MIRROR_URL: mirrorUrl } : {}),
          ...(config ? { VANE_WEB_URL: webUrl, VANE_SIGN_SECRET: secret } : {}),
        },
      )
      services.push(service)
      return { name, service, url, token, network } as const
    })

    let sharedUrl: string | undefined
    const localUsers: { address: Address; privateKey: Hex }[] = []
    if (isShared && databaseUrl && signerKey) {
      const signerToken = randomBytes(32).toString('base64url')
      const signerPort = portFor('VANE_SIGNER_PORT')
      const sharedPort = portFor('VANE_SHARED_MCP_PORT')
      const signer = launch(
        'Vane delegate signer',
        process.execPath,
        ['packages/mcp/dist/src/shared/startSigner.js'],
        root,
        {
          PORT: String(signerPort),
          VANE_SIGNER_CHAIN_ID: String(networks[network].chain.id),
          VANE_SIGNER_DATABASE_URL:
            options.VANE_SIGNER_DATABASE_URL ?? databaseUrl,
          VANE_SIGNER_MASTER_KEY: signerKey,
          VANE_SIGNER_TOKEN: signerToken,
        },
      )
      services.push(signer)
      const shared = launch(
        'Shared MCP',
        process.execPath,
        ['packages/mcp/dist/src/shared/startShared.js'],
        root,
        {
          ...common,
          DATABASE_URL: databaseUrl,
          PORT: String(sharedPort),
          VANE_MCP_ORIGIN: origin(sharedPort),
          VANE_WEB_URL: webUrl,
          VANE_SIGN_SECRET: secret,
          VANE_SIGNER_URL: origin(signerPort),
          VANE_SIGNER_TOKEN: signerToken,
          ...(mirrorUrl ? { VANE_MIRROR_URL: mirrorUrl } : {}),
        },
      )
      services.push(shared)
      sharedUrl = `${origin(sharedPort)}/mcp`
      await waitReady({
        name: 'Shared MCP',
        service: shared,
        signal,
        probe: async () =>
          (
            await fetch(new URL('/health', origin(sharedPort)), {
              signal: AbortSignal.timeout(2_000),
            })
          ).ok,
      })
      if (fixture) {
        const relay = createTestClient({
          chain: networks.local.chain,
          mode: 'anvil',
          transport: http(rpcUrl),
        })
        const buyer = createVane({
          network: 'local',
          rpcUrl,
          deployment: fixture.deployment,
          account: fixture.buyer.owner,
        })
        for (const _ of [1, 2]) {
          const privateKey = generatePrivateKey()
          const account = privateKeyToAccount(privateKey)
          const { address } = account
          await relay.setBalance({ address, value: parseEther('10') })
          await seedForkUsdc({ rpcUrl, account })
          await buyer.write.transferUsdc({
            recipient: address,
            amountUsdc: 100_000_000n,
          })
          localUsers.push({ address, privateKey })
        }
      }
    }

    await waitReady({
      name: 'Vane app',
      service: webService,
      signal,
      probe: async () => {
        const result = await fetch(`${webUrl}/api/health`, {
          signal: AbortSignal.timeout(10_000),
        })
        if (!result.ok) return false
        const body = await result.json()
        return (
          body.environment === network &&
          body.chainId === networks[network].chain.id
        )
      },
    })
    for (const endpoint of endpoints) {
      await waitReady({
        name: `${endpoint.name} MCP`,
        service: endpoint.service,
        signal,
        probe: async () =>
          (
            await fetch(endpoint.url, {
              method: 'POST',
              signal: AbortSignal.timeout(2_000),
            })
          ).status === 401,
      })
      const client = await connectMcp(endpoint)
      try {
        await client.call('get_epoch')
        if (isSmoke && network === 'testnet') {
          const tools = await client.tools()
          assert(!tools.includes('buy_cover') && !tools.includes('post_prices'))
          await client.call('get_feeds')
        }
      } finally {
        await client.close()
      }
    }

    console.log(
      `Vane ${network} · chain ${networks[network].chain.id}\nWeb: ${webUrl}`,
    )
    for (const { name, url } of endpoints) console.log(`MCP (${name}): ${url}`)
    if (fork)
      console.log(
        `Hedera Testnet fork at block ${hederaFork.block} · USDC ${hederaFork.usdc}`,
      )
    if (sharedUrl) console.log(`MCP (shared): ${sharedUrl}`)
    if (fixture)
      console.log(`Local RPC: ${rpcUrl}\nLocal manifest: ${deploymentPath}`)
    if (isSmoke) {
      if (fixture && sharedUrl) {
        await smokeShared({
          mcpUrl: sharedUrl,
          fixture,
          rpcUrl,
          secret,
          users: localUsers,
        })
      } else if (fixture) {
        const buyer = endpoints.find(({ name }) => name === 'buyer')
        const underwriter = endpoints.find(({ name }) => name === 'underwriter')
        assert(buyer && underwriter)
        await smokeLocal({
          fixture,
          rpcUrl,
          buyer,
          underwriter,
          webUrl,
          secret,
        })
      } else {
        console.log(
          'Testnet smoke passed: verified deployment, web health, epoch, and feeds.',
        )
      }
      return
    }

    await writePrivate(credentials, {
      environment: network,
      chainId: networks[network].chain.id,
      deploymentFile: deploymentPath,
      mcp: sharedUrl
        ? { shared: { url: sharedUrl } }
        : Object.fromEntries(
            endpoints.map(({ name, url, token }) => [name, { url, token }]),
          ),
      ...(localUsers.length ? { localUsers } : {}),
      ...(fixture
        ? {
            rpcUrl,
            owners: {
              buyer: {
                address: fixture.buyer.owner.address,
                privateKey: fixture.buyer.ownerKey,
              },
              underwriter: {
                address: fixture.underwriter.owner.address,
                privateKey: fixture.underwriter.ownerKey,
              },
            },
          }
        : {}),
    })
    console.log(`Private connection details: ${credentials}`)
    signal.throwIfAborted()
    const ended = await Promise.race([
      ...services.map(({ exited }) =>
        exited.then((message) => message ?? 'A Vane service exited.'),
      ),
      once(signal, 'abort').then(() => undefined),
    ])
    if (ended && !signal.aborted) throw new Error(ended)
  } catch (error) {
    if (!signal.aborted) throw error
  } finally {
    await supervisor.stop()
    await fork?.close()
    await rm(tsconfig, { force: true })
    await rm(join(web, '.next', `vane-${instance}`), {
      recursive: true,
      force: true,
    })
    await rm(scratch, { recursive: true, force: true })
  }
}

function activePorts(
  profile: Awaited<ReturnType<typeof readProfile>>,
  isShared: boolean,
): Record<string, number> {
  const { options } = profile
  if (isShared)
    return {
      VANE_WEB_PORT: options.VANE_WEB_PORT,
      VANE_SHARED_MCP_PORT: options.VANE_SHARED_MCP_PORT,
      VANE_SIGNER_PORT: options.VANE_SIGNER_PORT,
      ...(profile.network === 'local'
        ? { VANE_LOCAL_RPC_PORT: profile.options.VANE_LOCAL_RPC_PORT }
        : {}),
    }
  if (profile.network === 'local') {
    return {
      VANE_WEB_PORT: profile.options.VANE_WEB_PORT,
      VANE_LOCAL_RPC_PORT: profile.options.VANE_LOCAL_RPC_PORT,
      VANE_BUYER_PORT: profile.options.VANE_BUYER_PORT,
      VANE_UNDERWRITER_PORT: profile.options.VANE_UNDERWRITER_PORT,
    }
  }
  return {
    VANE_WEB_PORT: options.VANE_WEB_PORT,
    VANE_READONLY_PORT: profile.options.VANE_READONLY_PORT,
  }
}

function rolePort(role: 'buyer' | 'underwriter') {
  return role === 'buyer' ? 'VANE_BUYER_PORT' : 'VANE_UNDERWRITER_PORT'
}

function origin(port: number) {
  return `http://${host}:${port}`
}

async function writePrivate(path: string, data: unknown) {
  await writeFile(path, `${JSON.stringify(data, null, 2)}\n`, {
    mode: 0o600,
    flag: 'wx',
  })
}

async function readTestnetManifest(path: string) {
  try {
    return parseDeploymentManifest(
      JSON.parse(await readFile(path, 'utf8')),
      'testnet',
    )
  } catch {
    throw new Error(
      'VANE_DEPLOYMENT_FILE must point to a valid manifest tagged testnet with chain ID 296.',
    )
  }
}

try {
  await main()
} catch (error) {
  const message =
    error instanceof VaneError
      ? error.shortMessage
      : error instanceof Error
        ? error.message.split('\n')[0]
        : undefined
  console.error(message ?? 'Vane startup failed.')
  process.exitCode = 1
}
