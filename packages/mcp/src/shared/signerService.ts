import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto'
import { type Server } from 'node:http'

import { PrivateKey } from '@hiero-ledger/sdk'
import express from 'express'
import { Pool } from 'pg'
import { type Hex, parseTransaction } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { z } from 'zod'

import { networks, VaneError } from '@vane/sdk'

import {
  identityTopicErrorCodeSchema,
  identityTopicOperationSchema,
} from './identityTopicOperation.js'
import {
  decisionPublicationSchema,
  publishDecision,
} from './publishDecision.js'
import { signerIdentityTopic } from './signerIdentityTopic.js'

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
    await initialize(pool)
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

  app.post(
    '/delegates/:id/identity-topic',
    express.json({ limit: '4kb' }),
    async (req, res) => {
      if (chainId !== networks.testnet.chain.id) {
        res.sendStatus(404)
        return
      }
      const delegateId = identifier.parse(req.params.id)
      const operation = identityTopicOperationSchema.parse(req.body)
      const secret = await delegateKey(pool, key, delegateId)

      try {
        const result = await signerIdentityTopic({
          pool,
          delegateId,
          address: privateKeyToAccount(secret).address,
          agentKey: PrivateKey.fromStringECDSA(secret.slice(2)),
          operation,
        })
        res.json(result)
      } catch (error) {
        if (
          !(error instanceof VaneError) ||
          !identityTopicErrorCodeSchema.safeParse(error.code).success
        )
          throw error

        res.status(409).json({ code: error.code, message: error.shortMessage })
      }
    },
  )

  app.post(
    '/delegates/:id/decision',
    express.json({ limit: '4kb' }),
    async (req, res) => {
      if (chainId !== networks.testnet.chain.id) {
        res.sendStatus(404)
        return
      }
      const delegateId = identifier.parse(req.params.id)
      const { topicId, message } = decisionPublicationSchema.parse(req.body)
      const secret = await delegateKey(pool, key, delegateId)
      const result = await publishDecision({
        pool,
        delegateId,
        address: privateKeyToAccount(secret).address,
        agentKey: PrivateKey.fromStringECDSA(secret.slice(2)),
        topicId,
        message,
      })
      res.json(result)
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

async function initialize(pool: Pool) {
  const connection = await pool.connect()
  try {
    await connection.query('BEGIN')
    await connection.query(
      "SELECT pg_advisory_xact_lock(hashtext('vane:signer:init'))",
    )
    await connection.query(`
      CREATE TABLE IF NOT EXISTS vane_signer_keys (
        id text PRIMARY KEY, encrypted_key bytea NOT NULL
      );
      CREATE TABLE IF NOT EXISTS vane_signer_audit (
        delegate_id text NOT NULL REFERENCES vane_signer_keys(id),
        topic_id text NOT NULL, record_key text NOT NULL,
        transaction_id text, payload bytea NOT NULL, receipt jsonb,
        PRIMARY KEY (delegate_id, topic_id, record_key)
      );
      CREATE TABLE IF NOT EXISTS vane_signer_identity_topics (
        attempt_id uuid PRIMARY KEY,
        delegate_id text NOT NULL REFERENCES vane_signer_keys(id),
        signer_address text NOT NULL,
        generation bigint NOT NULL GENERATED ALWAYS AS IDENTITY,
        state jsonb NOT NULL
      );
      CREATE INDEX IF NOT EXISTS vane_signer_identity_topics_delegate
        ON vane_signer_identity_topics (delegate_id, signer_address, generation DESC);
    `)
    await connection.query('COMMIT')
  } catch (error) {
    await connection.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    connection.release()
  }
}

async function delegate(pool: Pool, key: Buffer, id: string) {
  return privateKeyToAccount(await delegateKey(pool, key, id))
}

async function delegateKey(pool: Pool, key: Buffer, id: string): Promise<Hex> {
  const {
    rows: [row],
  } = await pool.query<{ encrypted_key: Buffer }>(
    'SELECT encrypted_key FROM vane_signer_keys WHERE id = $1',
    [id],
  )
  if (!row) throw new Error('Delegate is not provisioned.')
  return unseal(key, id, row.encrypted_key)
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
