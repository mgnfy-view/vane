import { PrivateKey } from '@hiero-ledger/sdk'
import { type Address, type Hash } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'

import { createVane, type Vane, VaneError } from '@vane/sdk'
import { createHcs, type Decision, type Hcs } from '@vane/sdk/hcs'

import { publishApproval } from './ownerApprovals.js'
import { type Config } from './readConfig.js'
import { type createAgentIdentity } from './shared/createAgentIdentity.js'
import { type createApprovalStore } from './shared/createApprovalStore.js'
import { type playbookStore } from './shared/playbookStore.js'

type Audit = {
  readonly client: Hcs
  readonly accountId: string
  readonly uaid: string
  readonly role: 'buyer' | 'underwriter'
  topicId: string | undefined
}

/** Shared client, agent identity, and transaction serialization for a server. */
export type Runtime = {
  /** SDK bound to the server's deployment and delegated signer. */
  readonly sdk: Vane
  /** Role used for tool discovery. */
  readonly role: 'readonly' | 'buyer' | 'underwriter'
  /** Human signer and owner of the managed contract. */
  readonly owner: Address | undefined
  /** Address derived from the delegated key. */
  readonly signer: Address | undefined
  /** Approval service URL and shared authentication secret. */
  readonly approval:
    | {
        readonly url: string
        readonly secret: string
        readonly put: ReturnType<typeof createApprovalStore>['put']
      }
    | undefined
  /** Optional HCS identity using the same agent key. */
  readonly audit: Audit | undefined
  /** Publish a shared Testnet decision via the private signer. */
  readonly sharedAudit?: (
    topicId: string,
    message: Decision,
  ) => Promise<{ transactionId: string; sequence?: bigint }>
  /** Optional Testnet ERC-8004 bootstrap for this shared connection. */
  readonly agentIdentity?: ReturnType<typeof createAgentIdentity>
  /** Persistence scoped to this authenticated playbook connection. */
  readonly playbook?: ReturnType<typeof playbookStore>
  /** Bind a shared write to an idempotent request before executing a tool. */
  readonly sharedWrite?: (
    requestId: string,
    name: string,
    input: unknown,
    run: () => Promise<unknown>,
    beforeBroadcast?: () => Promise<void>,
    reconcile?: (
      hash: Hash,
      success: boolean,
    ) => Promise<Record<string, unknown>>,
  ) => Promise<unknown>
  /** Run a write while preventing competing submissions from this process. */
  readonly write: <T>(action: () => Promise<T>) => Promise<T>
}

/** Construct the configured SDK clients once for stdio or HTTP. */
export function createRuntime(config: Config): Runtime {
  const {
    VANE_AGENT_KEY: key,
    VANE_HCS_ACCOUNT_ID: accountId,
    VANE_AGENT_UAID: uaid,
    VANE_ROLE: role,
    VANE_OWNER: owner,
  } = config
  const account = key ? privateKeyToAccount(key) : undefined
  if (account && owner === account.address)
    throw new Error(
      'MCP requires a delegated agent key distinct from the owner.',
    )

  const sdk = createVane({
    network: config.VANE_ENV,
    deployment: config.deployment,
    ...(account ? { account } : {}),
    ...(config.VANE_RPC_URL ? { rpcUrl: config.VANE_RPC_URL } : {}),
    ...(config.VANE_MIRROR_URL ? { mirrorUrl: config.VANE_MIRROR_URL } : {}),
    pinReads: config.VANE_PIN_READS === 'true',
  })
  const audit: Audit | undefined =
    sdk.client.network === 'testnet' &&
    key &&
    accountId &&
    uaid &&
    role !== 'readonly'
      ? {
          client: createHcs({
            network: 'testnet',
            accountId,
            agentKey: PrivateKey.fromStringECDSA(key.slice(2)),
          }),
          accountId,
          uaid,
          role,
          topicId: undefined,
        }
      : undefined

  let isWriting = false
  async function write<T>(action: () => Promise<T>): Promise<T> {
    if (isWriting)
      throw new VaneError(
        'Another agent action is in progress. Wait for its result.',
        { code: 'agentBusy' },
      )
    isWriting = true
    try {
      return await action()
    } finally {
      isWriting = false
    }
  }

  const { VANE_WEB_URL: webUrl, VANE_SIGN_SECRET: secret } = config
  const approval: Runtime['approval'] =
    webUrl && secret
      ? { url: webUrl, secret, put: (link) => publishApproval(webUrl, link) }
      : undefined
  return { sdk, role, owner, signer: account?.address, approval, audit, write }
}
