import { Pool } from 'pg'

/** Open the application database and install its initial schema under a migration lock. */
export async function openDatabase(connectionString: string): Promise<Pool> {
  const pool = new Pool({
    connectionString,
    connectionTimeoutMillis: 5_000,
    query_timeout: 15_000,
    statement_timeout: 15_000,
  })
  pool.on('error', () => {
    process.stderr.write('Vane lost an idle Postgres connection.\n')
  })
  const client = await pool.connect().catch(async (error: unknown) => {
    await pool.end()
    throw error
  })
  try {
    await client.query('BEGIN')
    await client.query("SELECT pg_advisory_xact_lock(hashtext('vane:init'))")
    await client.query(`
      CREATE TABLE IF NOT EXISTS vane_oauth_clients (
        id text PRIMARY KEY, metadata jsonb NOT NULL
      );
      CREATE TABLE IF NOT EXISTS vane_oauth_requests (
        id text PRIMARY KEY, request jsonb NOT NULL,
        message text, expires_at timestamptz NOT NULL
      );
      CREATE TABLE IF NOT EXISTS vane_oauth_codes (
        id text PRIMARY KEY, request jsonb NOT NULL,
        owner text NOT NULL, role text NOT NULL, expires_at timestamptz NOT NULL
      );
      CREATE TABLE IF NOT EXISTS vane_oauth_tokens (
        access_id text PRIMARY KEY, refresh_id text NOT NULL UNIQUE,
        client_id text NOT NULL, resource text NOT NULL,
        owner text NOT NULL, role text NOT NULL,
        expires_at timestamptz NOT NULL, refresh_expires_at timestamptz NOT NULL
      );
      CREATE TABLE IF NOT EXISTS vane_transactions (
        chain_id integer NOT NULL, signer text NOT NULL,
        request_id uuid NOT NULL, fingerprint text NOT NULL,
        hash text NOT NULL, signed_transaction text NOT NULL,
        settled boolean NOT NULL DEFAULT false,
        PRIMARY KEY (chain_id, signer, request_id)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS vane_one_pending_transaction
        ON vane_transactions (chain_id, signer) WHERE NOT settled;
      CREATE TABLE IF NOT EXISTS vane_agent_identities (
        chain_id integer NOT NULL, market text NOT NULL,
        owner text NOT NULL, role text NOT NULL, state jsonb NOT NULL,
        PRIMARY KEY (chain_id, market, owner, role)
      );
    `)
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    client.release(true)
    await pool.end()
    throw error
  }
  client.release()
  return pool
}
