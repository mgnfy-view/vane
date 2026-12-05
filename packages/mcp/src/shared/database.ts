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
      CREATE TABLE IF NOT EXISTS vane_approvals (
        id text PRIMARY KEY, payload text NOT NULL,
        signature text NOT NULL UNIQUE, expires_at timestamptz NOT NULL
      );
      CREATE INDEX IF NOT EXISTS vane_approvals_expiry
        ON vane_approvals (expires_at);
      CREATE TABLE IF NOT EXISTS vane_transactions (
        chain_id integer NOT NULL, signer text NOT NULL,
        request_id uuid NOT NULL, fingerprint text NOT NULL,
        hash text NOT NULL, signed_transaction text NOT NULL,
        settled boolean NOT NULL DEFAULT false,
        PRIMARY KEY (chain_id, signer, request_id)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS vane_one_pending_transaction
        ON vane_transactions (chain_id, signer) WHERE NOT settled;
      CREATE TABLE IF NOT EXISTS vane_cover_selections (
        scope text NOT NULL, id uuid PRIMARY KEY, kind text NOT NULL,
        candidate_id uuid, expiry_sec bigint NOT NULL, payload jsonb NOT NULL,
        UNIQUE (scope, candidate_id)
      );
      CREATE INDEX IF NOT EXISTS vane_cover_selections_expiry
        ON vane_cover_selections (scope, kind, expiry_sec);
      CREATE TABLE IF NOT EXISTS vane_cover_analyses (
        id uuid PRIMARY KEY, scope text NOT NULL, payload jsonb NOT NULL
      );
      CREATE TABLE IF NOT EXISTS vane_seller_pricing (
        id uuid PRIMARY KEY, scope text NOT NULL, payload jsonb NOT NULL
      );
      CREATE TABLE IF NOT EXISTS vane_published_views (
        scope text NOT NULL, offer_key text NOT NULL, payload jsonb NOT NULL,
        PRIMARY KEY (scope, offer_key)
      );
      CREATE TABLE IF NOT EXISTS vane_seller_grids (
        scope text NOT NULL, epoch numeric NOT NULL, feed text NOT NULL, terms jsonb NOT NULL, frozen boolean NOT NULL,
        PRIMARY KEY (scope, epoch, feed)
      );
      CREATE TABLE IF NOT EXISTS vane_local_trail (
        topic_id text NOT NULL, sequence bigint NOT NULL, consensus_sec bigint NOT NULL,
        message jsonb NOT NULL, PRIMARY KEY (topic_id, sequence)
      );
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
