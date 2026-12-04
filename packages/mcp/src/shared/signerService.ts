import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto'
import { type Server } from 'node:http'

import express from 'express'
import { Pool } from 'pg'
import { type Hex, parseTransaction } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { z } from 'zod'

const identifier = z.string().regex(/^[\da-f]{64}$/)
const rawTransaction = z
  .string()
  .max(65_536)
  .regex(/^0x(?:[\da-f]{2})+$/i)
  .transform((value) => value as Hex)

/** Start the private delegate signer. Only this service can decrypt its keys. */
export async function signerService(parameters: {
  readonly databaseUrl: string
  readonly key: Buffer
  readonly token: string
  readonly chainId: number
  readonly host: string
  readonly port: number
}): Promise<{ readonly server: Server; readonly pool: Pool }> {
  const { databaseUrl, key, token, chainId, host, port } = parameters
  const pool = new Pool({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 10_000,
  })
  pool.on('error', () =>
    process.stderr.write('Vane signer lost an idle Postgres connection.\n'),
  )
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS vane_signer_keys (
      id text PRIMARY KEY, encrypted_key bytea NOT NULL
    )`)
  } catch (error) {
    await pool.end()
    throw error
  }

  const app = express()
  app.disable('x-powered-by')
  const expected = digest(`Bearer ${token}`)
  app.use((req, res, next) => {
    if (!timingSafeEqual(expected, digest(req.headers.authorization ?? ''))) {
      res.sendStatus(401)
      return
    }
    next()
  })

  app.get('/health', async (_req, res) => {
    await pool.query('SELECT 1')
    res.json({ chainId })
  })

  app.post('/delegates/:id', async (req, res) => {
    const id = identifier.parse(req.params.id)
    await pool.query(
      'INSERT INTO vane_signer_keys (id, encrypted_key) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [id, seal(key, id, generatePrivateKey())],
    )
    const account = await delegate(pool, key, id)
    res.json({ address: account.address })
  })

  app.post(
    '/delegates/:id/sign',
    express.json({ limit: '67kb' }),
    async (req, res) => {
      const id = identifier.parse(req.params.id)
      const input = z.object({ transaction: rawTransaction }).parse(req.body)
      const transaction = parseTransaction(input.transaction)
      if (
        transaction.chainId !== chainId ||
        !transaction.to ||
        transaction.r ||
        transaction.s
      ) {
        res.sendStatus(400)
        return
      }
      // Vane delegates pay gas and call contracts. Owner approvals handle native funding.
      if (transaction.value && transaction.value !== 0n) {
        res.sendStatus(400)
        return
      }
      const account = await delegate(pool, key, id)
      const serialized = await account.signTransaction(transaction)
      res.json({ transaction: serialized })
    },
  )

  app.use(
    (
      _error: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      res.sendStatus(400)
    },
  )

  try {
    const server = await new Promise<Server>((resolve, reject) => {
      const listener = app.listen(port, host, () => resolve(listener))
      listener.once('error', reject)
    })
    return { server, pool }
  } catch (error) {
    await pool.end()
    throw error
  }
}

async function delegate(pool: Pool, key: Buffer, id: string) {
  const {
    rows: [row],
  } = await pool.query<{ encrypted_key: Buffer }>(
    'SELECT encrypted_key FROM vane_signer_keys WHERE id = $1',
    [id],
  )
  if (!row) throw new Error('Delegate is not provisioned.')
  return privateKeyToAccount(unseal(key, id, row.encrypted_key))
}

function seal(key: Buffer, id: string, value: Hex) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(id))
  const encrypted = Buffer.concat([
    cipher.update(value, 'utf8'),
    cipher.final(),
  ])
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted])
}

function unseal(key: Buffer, id: string, envelope: Buffer): Hex {
  const cipher = createDecipheriv('aes-256-gcm', key, envelope.subarray(0, 12))
  cipher.setAAD(Buffer.from(id))
  cipher.setAuthTag(envelope.subarray(12, 28))
  const text = Buffer.concat([
    cipher.update(envelope.subarray(28)),
    cipher.final(),
  ]).toString('utf8')
  // AES-GCM authenticates this value as the original private key.
  return text as Hex
}

function digest(value: string) {
  return createHash('sha256').update(value).digest()
}
