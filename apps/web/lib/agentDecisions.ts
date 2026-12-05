import 'server-only'

import { isAddress } from 'viem'

import { pgTrail, readLocalTopics } from '@vane/mcp/shared'
import {
  type Decision,
  type DecisionTrailEntry,
  readDecisionProfile,
  readVerifiedDecisionTopic,
  readDecisionTrail,
  type Vane,
} from '@vane/sdk'

import { webDatabase } from './webDatabase'

export type AgentDecision = Omit<DecisionTrailEntry, 'message'> & {
  readonly message: Decision
  readonly topicId: string
  readonly agent: string
  readonly source: 'HCS' | 'Local trail'
}

export function featuredAgents(): string[] {
  return [
    ...new Set(
      (process.env.VANE_FEATURED_AGENTS ?? '')
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  ]
}

/** Read the latest public decisions from a lookup or the configured featured agents. */
export async function readAgentDecisions(
  sdk: Vane,
  agent: string | undefined,
  limit: number,
): Promise<{ entries: AgentDecision[]; notice?: string }> {
  if (agent && !isAddress(agent) && !/^0\.0\.[1-9]\d*$/.test(agent))
    return { entries: [], notice: 'Enter a Hedera account ID or EVM address.' }

  const featured = featuredAgents()
  const signal = AbortSignal.timeout(8_000)
  const options = { order: 'desc', signal } as const
  try {
    if (sdk.client.network === 'local') {
      const pool = await webDatabase()
      if (!pool) return { entries: [], notice: 'Local trails need Postgres.' }
      const trail = pgTrail(
        pool,
        async () => (await sdk.client.publicClient.getBlock()).timestamp,
      )
      const topics = await readLocalTopics(pool, {
        market: sdk.client.deployment.market,
        ...(agent ? { agent } : {}),
      })
      const selected =
        agent || !featured.length
          ? topics
          : topics.filter((topic) =>
              featured.some((id) => id.toLowerCase() === topic.agent),
            )
      const entries = await Promise.all(
        selected.map(({ topicId, agent }) =>
          collect(
            trail.read(topicId, options),
            { topicId, agent, source: 'Local trail' },
            limit,
          ),
        ),
      )
      return { entries: merge(entries, limit) }
    }

    const { mirror } = sdk
    if (!mirror)
      return { entries: [], notice: 'The Mirror Node is unavailable.' }
    const accounts = agent ? [agent] : featured
    const results = await Promise.allSettled(
      accounts.map(async (account) => {
        const topic = await readVerifiedDecisionTopic(mirror, {
          agent: account,
          signal,
        })
        if (topic.status !== 'verified') return []
        const { topicId } = topic
        const profile = await readDecisionProfile(mirror, { topicId })
        if (profile.status !== 'ready') return []
        return collect(
          readDecisionTrail(mirror, { topicId, ...options }),
          {
            topicId,
            agent: account,
            source: 'HCS',
          },
          limit,
          profile.profile,
        )
      }),
    )
    const entries = merge(
      results.flatMap((result) =>
        result.status === 'fulfilled' ? [result.value] : [],
      ),
      limit,
    )
    const notice = results.some((result) => result.status === 'rejected')
      ? 'Some decision trails are temporarily unavailable.'
      : undefined
    return { entries, ...(notice ? { notice } : {}) }
  } catch {
    return {
      entries: [],
      notice: 'The decision trail is temporarily unavailable.',
    }
  }
}

async function collect(
  entries: AsyncIterable<DecisionTrailEntry>,
  topic: Pick<AgentDecision, 'source' | 'agent' | 'topicId'>,
  limit: number,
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
    decisions.push({ ...entry, ...topic, message })
    if (decisions.length === limit) break
  }
  return decisions
}

function merge(groups: AgentDecision[][], limit: number) {
  return groups
    .flat()
    .sort((left, right) => {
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
    .slice(0, limit)
}

function timestampNs(timestamp: string) {
  const [seconds = '0', fraction = ''] = timestamp.split('.')
  return BigInt(seconds) * 1_000_000_000n + BigInt(fraction.padEnd(9, '0'))
}
