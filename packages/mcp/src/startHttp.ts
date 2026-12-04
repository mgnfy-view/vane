import { createHash, timingSafeEqual } from 'node:crypto'
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http'

import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'

import { type Runtime } from './createRuntime.js'
import { createServer } from './createServer.js'

/** Listen with stateless Streamable HTTP and a bearer token bound to this role. */
export async function startHttp(
  runtime: Runtime,
  parameters: {
    readonly host: string
    readonly port: number
    readonly token: string
  },
): Promise<Server> {
  const { host, port, token } = parameters
  const expected = digest(`Bearer ${token}`)
  const server = createHttpServer((req, res) => {
    route(runtime, expected, req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500)
      res.end()
    })
  })

  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => {
      server.off('error', reject)
      resolve(server)
    })
  })
}

async function route(
  runtime: Runtime,
  expected: Buffer,
  req: IncomingMessage,
  res: ServerResponse,
) {
  if (req.url !== '/mcp') return res.writeHead(404).end()
  // Browser origins are unsupported. This also blocks local DNS-rebinding requests.
  if (req.headers.origin) return res.writeHead(403).end()
  if (!timingSafeEqual(digest(req.headers.authorization ?? ''), expected))
    return res
      .writeHead(401, { 'WWW-Authenticate': 'Bearer realm="Vane MCP"' })
      .end()
  if (req.method !== 'POST') return res.writeHead(405, { Allow: 'POST' }).end()

  const server = createServer(runtime)
  const transport = new StreamableHTTPServerTransport({
    enableJsonResponse: true,
  })
  res.once('close', () =>
    server.close().catch(() => {
      /* Socket already closed. */
    }),
  )
  await server.connect(transport)
  await transport.handleRequest(req, res)
}

function digest(value: string) {
  return createHash('sha256').update(value).digest()
}
