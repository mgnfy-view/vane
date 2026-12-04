import { createServer, type IncomingMessage } from 'node:http'

import {
  getHIP719Code,
  getHtsStorageAt,
  setLedgerId,
} from '@hashgraph/system-contracts-forking'
import { type Hex, toHex } from 'viem'
import { z } from 'zod'

import { createForkMirror } from './createForkMirror.ts'
import { hederaFork } from './hederaFork.ts'

const requestSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.number().int(), z.string(), z.null()]),
  method: z.string(),
  params: z.array(z.unknown()).default([]),
})
type ForkRequest = z.infer<typeof requestSchema>

const allowedReads = new Set([
  'eth_blockNumber',
  'eth_chainId',
  'eth_gasPrice',
  'eth_getBalance',
  'eth_getBlockByHash',
  'eth_getBlockByNumber',
  'eth_getCode',
  'eth_getLogs',
  'eth_getStorageAt',
  'eth_getTransactionByHash',
  'eth_getTransactionCount',
  'eth_getTransactionReceipt',
  'net_version',
])
const forkResponse = z.object({ result: z.unknown().optional() }).passthrough()

/** Serve HTS and USDC state from a loopback-only, read-only fork RPC. */
export async function startHederaFork(parameters: {
  readonly rpcUrl: string
  readonly mirrorUrl: string
  readonly htsCode: Hex
}): Promise<{ readonly url: string; readonly close: () => Promise<void> }> {
  const { rpcUrl, mirrorUrl, htsCode } = parameters
  const chain = forkResponse.parse(
    await upstream(rpcUrl, {
      jsonrpc: '2.0',
      id: 0,
      method: 'eth_chainId',
      params: [],
    }),
  )
  if (Number(chain.result) !== hederaFork.chainId)
    throw new Error('The fork RPC must serve Hedera Testnet chain 296.')

  const mirror = createForkMirror(mirrorUrl)
  const [block, mirrorHash] = await Promise.all([
    upstream(rpcUrl, {
      jsonrpc: '2.0',
      id: 0,
      method: 'eth_getBlockByNumber',
      params: [toHex(hederaFork.block), false],
    }),
    mirror.readBlockHash(hederaFork.block),
  ])
  const { hash } = z
    .object({ hash: z.string().regex(/^0x[\da-f]{64}$/i) })
    .parse(block.result)
  // The JSON-RPC relay exposes the first 32 bytes of Hedera's 48-byte block hash.
  if (
    !mirrorHash
      .toLowerCase()
      .replace(/^0x/, '')
      .startsWith(hash.toLowerCase().slice(2))
  )
    throw new Error(
      'The Testnet RPC and Mirror Node disagree on the pinned fork block.',
    )

  setLedgerId(hederaFork.chainId)
  const reads = async (request: ForkRequest) => {
    const [rawAddress, slot] = request.params
    const address =
      typeof rawAddress === 'string' ? rawAddress.toLowerCase() : undefined
    if (request.method === 'eth_getCode') {
      if (address === hederaFork.hts) return reply(request.id, htsCode)
      if (address === hederaFork.usdc)
        return reply(request.id, getHIP719Code(address))
    }
    if (
      request.method === 'eth_getStorageAt' &&
      (address === hederaFork.hts || address === hederaFork.usdc) &&
      typeof slot === 'string'
    ) {
      const value = await getHtsStorageAt(
        address,
        slot,
        hederaFork.block,
        mirror,
      )
      if (value !== null) return reply(request.id, value)
    }
    return upstream(rpcUrl, request)
  }
  const server = createServer(async (req, res) => {
    let id: ForkRequest['id'] = null
    res.setHeader('Content-Type', 'application/json')
    try {
      if (req.method !== 'POST' || req.url !== '/') {
        res.writeHead(404).end()
        return
      }
      const request = await readRequest(req)
      id = request.id
      if (!allowedReads.has(request.method)) {
        res.end(
          JSON.stringify(
            errorReply(id, -32601, 'Fork RPC serves state reads only.'),
          ),
        )
        return
      }
      res.end(JSON.stringify(await reads(request)))
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Unknown error'
      res.end(JSON.stringify(errorReply(id, -32000, detail)))
    }
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (!address || typeof address === 'string')
    throw new Error('The Hedera fork RPC has no port.')

  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}

async function readRequest(req: IncomingMessage) {
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 65_536) throw new Error('Fork RPC request is too large.')
    chunks.push(chunk)
  }
  return requestSchema.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')))
}

async function upstream(url: string, request: ForkRequest) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    redirect: 'error',
    signal: AbortSignal.timeout(12_000),
  })
  if (!response.ok)
    throw new Error(`Hedera RPC returned HTTP ${response.status}.`)
  const payload = forkResponse.parse(await response.json())
  if (
    request.method === 'eth_getBlockByNumber' ||
    request.method === 'eth_getBlockByHash'
  ) {
    const block = z
      .object({ transactions: z.array(z.unknown()) })
      .passthrough()
      .safeParse(payload.result)
    if (block.success) {
      // Hedera's relay can omit access lists on typed transactions in historical blocks.
      const transactions = block.data.transactions.map((tx) => {
        const item = z
          .object({ type: z.string(), accessList: z.unknown().optional() })
          .passthrough()
          .safeParse(tx)
        if (!item.success || item.data.type === '0x0') return tx
        return { ...item.data, accessList: item.data.accessList ?? [] }
      })
      return { ...payload, result: { ...block.data, transactions } }
    }
  }
  return payload
}

function reply(id: ForkRequest['id'], result: unknown) {
  return { jsonrpc: '2.0', id, result }
}

function errorReply(id: ForkRequest['id'], code: number, message: string) {
  return { jsonrpc: '2.0', id, error: { code, message } }
}
