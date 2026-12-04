import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'

import { VaneError, verifyDeployment } from '@vane/sdk'

import { createRuntime } from './createRuntime.js'
import { createServer } from './createServer.js'
import { readConfig } from './readConfig.js'
import { startHttp } from './startHttp.js'

let shutdown: (() => Promise<unknown>) | undefined
try {
  const config = readConfig(process.env)
  const runtime = createRuntime(config)
  await verifyDeployment(runtime.sdk.client)
  if (config.VANE_TRANSPORT === 'http' && config.VANE_HTTP_TOKEN) {
    const http = await startHttp(runtime, {
      host: config.VANE_HTTP_HOST,
      port: config.VANE_HTTP_PORT,
      token: config.VANE_HTTP_TOKEN,
    })
    shutdown = async () => {
      runtime.audit?.client.close()
      await new Promise<void>((resolve) => {
        http.close(() => resolve())
      })
    }
    process.stderr.write(
      `Vane MCP listening on ${config.VANE_HTTP_HOST}:${config.VANE_HTTP_PORT}/mcp.\n`,
    )
  } else {
    const mcp = createServer(runtime)
    shutdown = async () => {
      runtime.audit?.client.close()
      await mcp.close()
    }
    process.stdin.once('end', close)
    await mcp.connect(new StdioServerTransport())
  }

  process.once('SIGINT', close)
  process.once('SIGTERM', close)
} catch (error) {
  const detail =
    error instanceof VaneError
      ? error.shortMessage
      : 'Check VANE_ENV, the deployment manifest, the relay, and role settings.'
  process.stderr.write(`Vane MCP could not start. ${detail}\n`)
  process.exitCode = 1
  await shutdown?.()
}

function close() {
  shutdown?.().catch(() => {
    process.exitCode = 1
  })
}
