import { custom } from 'viem'
import { expect, test } from 'vitest'

import { createVaneClient } from '../src/createVaneClient.js'
import { parseDeploymentManifest } from '../src/parseDeploymentManifest.js'
import { resolveRpcUrl } from '../src/resolveRpcUrl.js'
import { verifyDeployment } from '../src/verifyDeployment.js'
import { deployment } from './fixtures.js'

test('rejects a deployment or relay selected from the other environment', () => {
  const manifest = { ...deployment, environment: 'local', chainId: 31337 }

  expect(parseDeploymentManifest(manifest, 'local')).toEqual(manifest)
  expect(() => parseDeploymentManifest(manifest, 'testnet')).toThrow(
    'does not match testnet chain 296',
  )
  expect(() => resolveRpcUrl('local', 'https://example.com/api')).toThrow(
    'loopback RPC URL',
  )
  expect(() => resolveRpcUrl('testnet', 'http://127.0.0.1:8545')).toThrow(
    'HTTPS Testnet relay',
  )
})

test('rejects an RPC chain mismatch before checking contract addresses', async () => {
  const methods: string[] = []
  const client = createVaneClient({
    network: 'testnet',
    deployment,
    transport: custom(
      {
        async request({ method }) {
          methods.push(method)
          return '0x7a69'
        },
      },
      { retryCount: 0 },
    ),
  })

  await expect(verifyDeployment(client)).rejects.toMatchObject({
    code: 'wrongChain',
  })
  expect(methods).toEqual(['eth_chainId'])
})
