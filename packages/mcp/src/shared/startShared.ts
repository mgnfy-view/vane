import { verifyDeployment } from '@vane/sdk'

import { openDatabase } from './database.js'
import { readSharedConfig } from './readSharedConfig.js'
import { startSharedHttp } from './startSharedHttp.js'

try {
  const config = readSharedConfig(process.env)
  await verifyDeployment(config.sdk.client)
  const pool = await openDatabase(config.databaseUrl)
  try {
    const server = await startSharedHttp({ ...config.http, pool })
    process.stderr.write('Vane shared MCP listening.\n')
    const close = () => {
      server.close(() =>
        pool.end().catch(() => {
          process.exitCode = 1
        }),
      )
    }
    process.once('SIGINT', close)
    process.once('SIGTERM', close)
  } catch (error) {
    await pool.end()
    throw error
  }
} catch {
  process.stderr.write(
    'Could not start shared Vane MCP. Check the deployment, public origin, signer, and Postgres settings.\n',
  )
  process.exitCode = 1
}
