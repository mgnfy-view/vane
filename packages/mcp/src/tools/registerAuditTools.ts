import { type McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'

import {
  readDecisionProfile,
  readDecisionTopic,
  readDecisionTrail,
  VaneError,
  verifyDecisionTopic,
} from '@vane/sdk'

import { type Runtime } from '../createRuntime.js'
import { recordAudit } from '../recordAudit.js'
import { registerTool } from '../registerTool.js'
import { address, summary, uint } from '../schemas.js'

/** Expose public audit history and the configured agent’s own HCS tools. */
export function registerAuditTools(server: McpServer, runtime: Runtime): void {
  const { sdk, audit } = runtime
  const { mirror, links } = sdk
  if (!mirror || !links) return
  const agentId = z.string().regex(/^0\.0\.[1-9]\d*$/)
  registerTool(server, runtime, {
    name: 'get_decision_trail',
    description:
      'Discover an agent’s public decision topic from its Hedera account memo and read its earliest verified entries.',
    schema: z.strictObject({
      agent: z.union([address, agentId]),
      limit: z.number().int().min(1).max(40).default(15),
    }),
    access: 'read',
    run: async ({ agent, limit }) => {
      const topicId = await readDecisionTopic(mirror, { agent })
      if (!topicId) return { status: 'unpublished' }
      if (!(await verifyDecisionTopic(mirror, { agent, topicId })))
        return { status: 'unverified', topicId }

      const profile = await readDecisionProfile(mirror, { topicId })
      if (profile.status !== 'ready') return { ...profile, topicId }

      const entries = []
      for await (const entry of readDecisionTrail(mirror, { topicId })) {
        entries.push(entry)
        if (entries.length === limit) break
      }
      return {
        status: 'ready',
        topicId,
        link: links.topic(topicId),
        entries,
      }
    },
  })

  if (!audit) return
  registerTool(server, runtime, {
    name: 'setup_decision_topic',
    description:
      'Resume or provision this agent’s one public HCS topic and publish its profile.',
    schema: z.strictObject({}),
    access: 'write',
    run: () =>
      runtime.write(async () => {
        const result = await audit.client.setupDecisionTopic({
          profile: {
            v: 1,
            kind: 'profile',
            uaid: audit.uaid,
            role: audit.role,
          },
        })
        audit.topicId = result.topicId
        return { ...result, link: links.topic(result.topicId) }
      }),
  })
  registerTool(server, runtime, {
    name: 'log_decision',
    description:
      'Record why the agent skipped, rejected, or reviewed an opportunity. Confirmed writes are logged automatically.',
    schema: z.strictObject({
      epoch: uint,
      kind: z.enum(['skip', 'review', 'rejected']),
      summary,
    }),
    access: 'write',
    run: (decision) =>
      runtime.write(async () => {
        const result = await recordAudit(runtime, decision)
        if (result.status !== 'recorded')
          throw new VaneError(
            'The decision was not confirmed on HCS. Check your topic setup and recent messages before retrying.',
            { code: result.status },
          )
        return result
      }),
  })
}
