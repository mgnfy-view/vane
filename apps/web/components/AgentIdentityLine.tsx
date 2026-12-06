import { agentIdentityRegistry, type Vane } from '@vane/sdk'

import { type DecisionIdentity } from '../lib/decisionIdentity'

import { Icon } from './Icon'

/** Show the published identity and its topic using the explorer for this network. */
export function AgentIdentityLine({
  identity,
  links,
}: {
  identity: DecisionIdentity
  links: Vane['links'] | undefined
}) {
  const { agentId, role, topicId, source } = identity
  const explorer = source === 'HCS' && links
  return (
    <p className="small muted">
      {agentId !== undefined && (
        <>
          <Icon name="identity" />{' '}
          {explorer ? (
            <a
              className="figure"
              href={explorer.contract(agentIdentityRegistry)}
            >
              Agent #{agentId}
            </a>
          ) : (
            <span className="figure">Agent #{agentId}</span>
          )}
          {' · ERC-8004'}
        </>
      )}
      {role && (
        <>
          {agentId !== undefined && ' · '}
          {role === 'buyer' ? 'Buyer' : 'Underwriter'}
        </>
      )}
      {topicId && explorer && (
        <>
          {(role || agentId !== undefined) && (
            <span className="topicSeparator"> · </span>
          )}
          <a className="figure identityTopic" href={explorer.topic(topicId)}>
            Topic {topicId} ↗
          </a>
        </>
      )}
    </p>
  )
}
