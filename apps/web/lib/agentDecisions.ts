import 'server-only'

import { isAddress, toHex } from 'viem'

import { pgTrail, readLocalTopics } from '@vane/mcp/shared'
import {
  type AgentProfile,
  type Decision,
  type DecisionTrailEntry,
  readDecisionProfile,
  readVerifiedDecisionTopic,
  readDecisionTrail,
  type Vane,
} from '@vane/sdk'

import { type DecisionIdentity, identityFromProfile } from './decisionIdentity'
import { discoverMarketDelegates } from './marketAgentDiscovery'
import { webDatabase } from './webDatabase'

export type AgentDecision = Omit<DecisionTrailEntry, 'message'> &
  DecisionIdentity & {
    readonly message: Decision
    readonly topicId: string
    readonly role: Decision['role']
  }

function configuredAgents(value: string | undefined) {
  return (value ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
}

async function selectAgents(sdk: Vane, candidates: string[], hidden: string[]) {
  const ids = [...new Set([...hidden, ...candidates])]
  const signal = AbortSignal.timeout(8_000)
  const keys = new Map(
    await Promise.all(
      ids.map(async (id) => {
        let key = id.toLowerCase()
        if (sdk.mirror && /^0\.0\.[1-9]\d*$/.test(id)) {
          const account = await sdk.mirror.accountInfo(id, signal)
          if (account)
            key =
              account.evm_address?.toLowerCase() ??
              toHex(BigInt(id.slice(4)), { size: 20 })
        }
        return [id, key] as const
      }),
    ),
  )
  const seen = new Set(hidden.map((id) => keys.get(id)))
  return candidates
    .filter((id) => {
      const key = keys.get(id)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, 20)
}

/** Resolve identity independently of how many recent decisions a topic has. */
export async function readAgentIdentity(
  sdk: Vane,
  agent: string,
  localTopicId?: string,
): Promise<{
  identity: DecisionIdentity
  profile?: AgentProfile | undefined
  entries?: AsyncIterable<DecisionTrailEntry>
}> {
  const signal = AbortSignal.timeout(8_000)
  let profile: AgentProfile | undefined
  if (sdk.client.network === 'local') {
    const pool = await webDatabase()
    if (!pool) throw new Error('Local trails need Postgres.')
    const topicId =
      localTopicId ??
      (
        await readLocalTopics(pool, {
          market: sdk.client.deployment.market,
          agent,
        })
      )[0]?.topicId
    const topic = { agent, source: 'Local trail', verified: false } as const
    if (!topicId) return { identity: topic }
    const trail = pgTrail(
      pool,
      async () => (await sdk.client.publicClient.getBlock()).timestamp,
    )
    for await (const entry of trail.read(topicId, { order: 'asc', signal })) {
      if (entry.sequence === 1n && entry.message.kind === 'profile')
        profile = entry.message
      break
    }
    return {
      identity: identityFromProfile({ ...topic, topicId }, profile),
      profile,
      entries: trail.read(topicId, { order: 'desc', signal }),
    }
  }
  if (!sdk.mirror) throw new Error('The Mirror Node is unavailable.')
  const topic = await readVerifiedDecisionTopic(sdk.mirror, { agent, signal })
  const base = {
    agent,
    source: 'HCS',
    verified: topic.status === 'verified',
  } as const
  if (topic.status === 'unpublished') return { identity: base }
  const { topicId } = topic
  const identity = { ...base, topicId }
  if (!identity.verified) return { identity }
  const result = await readDecisionProfile(sdk.mirror, { topicId, signal })
  if (result.status !== 'ready') return { identity }
  profile = result.profile
  return {
    identity: identityFromProfile(identity, profile),
    profile,
    entries: readDecisionTrail(sdk.mirror, { topicId, order: 'desc', signal }),
  }
}

type DecisionFeed = {
  entries: AgentDecision[]
  agents: DecisionIdentity[]
  notice?: string
}

export const activityFeedLimit = 20

const feedCache = new Map<
  string,
  { pending: Promise<DecisionFeed>; expires: number }
>()

function feedKey(sdk: Vane, limit: number | 'home') {
  return JSON.stringify([
    sdk.client.network,
    process.env.VANE_FEATURED_AGENTS ?? '',
    process.env.VANE_HIDDEN_AGENTS ?? '',
    limit,
  ])
}

/** Refresh the Activity feed while allowing concurrent renders to share a pending read. */
export function expireActivityFeed(sdk: Vane): void {
  const key = feedKey(sdk, activityFeedLimit)
  if (feedCache.get(key)?.expires !== Infinity) feedCache.delete(key)
}

/** Cache complete default feeds. Direct lookups always read the agent's current topic. */
export function readAgentDecisions(
  sdk: Vane,
  agent: string | undefined,
  limit: number | 'home',
): Promise<DecisionFeed> {
  if (agent) return loadAgentDecisions(sdk, agent, limit)
  const key = feedKey(sdk, limit)
  const cached = feedCache.get(key)
  if (cached && cached.expires > Date.now()) return cached.pending

  const pending = loadAgentDecisions(sdk, undefined, limit)
  const entry = { pending, expires: Infinity }
  feedCache.set(key, entry)
  void pending.then(
    (feed) => {
      if (feed.notice) feedCache.delete(key)
      else entry.expires = Date.now() + 30_000
    },
    () => feedCache.delete(key),
  )
  return pending
}

async function loadAgentDecisions(
  sdk: Vane,
  agent: string | undefined,
  limit: number | 'home',
): Promise<DecisionFeed> {
  const empty = { entries: [], agents: [] }
  if (agent && !isAddress(agent) && !/^0\.0\.[1-9]\d*$/.test(agent))
    return { ...empty, notice: 'Enter a Hedera account ID or EVM address.' }
  try {
    const local = sdk.client.network === 'local'
    const configured = configuredAgents(process.env.VANE_FEATURED_AGENTS)
    const hidden = configuredAgents(process.env.VANE_HIDDEN_AGENTS)
    const pool = local ? await webDatabase() : undefined
    if (local && !pool)
      return { ...empty, notice: 'Local trails need Postgres.' }
    if (!local && !sdk.mirror)
      return { ...empty, notice: 'The Mirror Node is unavailable.' }
    const topics = pool
      ? await readLocalTopics(pool, { market: sdk.client.deployment.market })
      : []
    let discoveryFailed = false
    const discovered = agent
      ? []
      : local
        ? topics.map((t) => t.agent)
        : await discoverMarketDelegates(sdk).catch(() => {
            discoveryFailed = true
            return []
          })
    const accounts = await selectAgents(
      sdk,
      agent ? [agent] : [...configured, ...discovered],
      hidden,
    )
    const results = await Promise.allSettled(
      accounts.map(async (account) => {
        const topic = topics.find(
          (t) => t.agent.toLowerCase() === account.toLowerCase(),
        )
        const { identity, entries, profile } = await readAgentIdentity(
          sdk,
          account,
          topic?.topicId,
        )
        const topicId = identity.topicId
        const decisions =
          entries && topicId
            ? await collect(entries, { ...identity, topicId }, limit, profile)
            : []
        return { identity, decisions }
      }),
    )
    const groups = results.flatMap((result) =>
      result.status === 'fulfilled' ? [result.value] : [],
    )
    return {
      entries: merge(
        groups.map((group) => group.decisions),
        limit,
      ),
      agents: groups.map((group) => group.identity),
      ...((discoveryFailed ||
        results.some((result) => result.status === 'rejected')) && {
        notice: 'Some decision trails are temporarily unavailable.',
      }),
    }
  } catch {
    return {
      ...empty,
      notice: 'The decision trail is temporarily unavailable.',
    }
  }
}

async function collect(
  entries: AsyncIterable<DecisionTrailEntry>,
  topic: DecisionIdentity & { topicId: string },
  limit: number | 'home',
  profile?: Pick<Decision, 'uaid' | 'role'>,
) {
  const decisions: AgentDecision[] = []
  for await (const entry of entries) {
    const { message } = entry
    if (
      message.kind === 'profile' ||
      (profile &&
        (message.uaid !== profile.uaid || message.role !== profile.role))
    )
      continue
    if (
      limit === 'home' &&
      (!homeKinds.has(message.kind) ||
        decisions.some((decision) => decision.message.kind === message.kind))
    )
      continue
    decisions.push({
      ...entry,
      ...topic,
      role: profile?.role ?? message.role,
      message,
    })
    if (decisions.length === (limit === 'home' ? homeKinds.size : limit)) break
  }
  return decisions
}

const homeKinds = new Set<Decision['kind']>(['buy', 'skip', 'reprice'])

function merge(groups: AgentDecision[][], limit: number | 'home') {
  const sorted = groups.flat().sort((left, right) => {
    const leftTime = timestampNs(left.timestamp)
    const rightTime = timestampNs(right.timestamp)
    if (leftTime !== rightTime) return leftTime > rightTime ? -1 : 1
    if (left.topicId !== right.topicId)
      return left.topicId.localeCompare(right.topicId)
    return left.sequence < right.sequence
      ? 1
      : left.sequence > right.sequence
        ? -1
        : 0
  })
  if (limit !== 'home') return sorted.slice(0, limit)
  const selected = new Set<AgentDecision>()
  const kinds = new Set<Decision['kind']>()
  const pairs = new Set<string>()
  for (const preferNewKind of [true, false]) {
    for (const decision of sorted) {
      const kind = decision.message.kind
      const pair = `${decision.topicId}:${kind}`
      if (pairs.has(pair) || (preferNewKind && kinds.has(kind))) continue
      selected.add(decision)
      kinds.add(kind)
      pairs.add(pair)
      if (selected.size === 3) break
    }
    if (selected.size === 3) break
  }
  return sorted.filter((decision) => selected.has(decision))
}

function timestampNs(timestamp: string) {
  const [seconds = '0', fraction = ''] = timestamp.split('.')
  return BigInt(seconds) * 1_000_000_000n + BigInt(fraction.padEnd(9, '0'))
}
