import { z } from 'zod'

import { signerService } from './signerService.js'

const config = z
  .object({
    VANE_SIGNER_DATABASE_URL: z.url(),
    VANE_SIGNER_MASTER_KEY: z.string().regex(/^[a-f\d]{64}$/i),
    VANE_SIGNER_TOKEN: z.string().min(32),
    VANE_SIGNER_CHAIN_ID: z.coerce.number().int().positive(),
    VANE_SIGNER_HOST: z.string().default('127.0.0.1'),
    PORT: z.coerce.number().int().min(1024).max(65_535).default(8794),
  })
  .safeParse(process.env)

if (!config.success) {
  process.stderr.write('Check the Vane signer environment.\n')
  process.exitCode = 1
} else {
  try {
    const env = config.data
    const { server, pool } = await signerService({
      databaseUrl: env.VANE_SIGNER_DATABASE_URL,
      key: Buffer.from(env.VANE_SIGNER_MASTER_KEY, 'hex'),
      token: env.VANE_SIGNER_TOKEN,
      chainId: env.VANE_SIGNER_CHAIN_ID,
      host: env.VANE_SIGNER_HOST,
      port: env.PORT,
    })
    process.stderr.write('Vane delegate signer listening.\n')
    const close = () => {
      server.close(() =>
        pool.end().catch(() => {
          process.exitCode = 1
        }),
      )
    }
    process.once('SIGINT', close)
    process.once('SIGTERM', close)
  } catch {
    process.stderr.write(
      'Could not start the Vane signer. Check its listener and database.\n',
    )
    process.exitCode = 1
  }
}
