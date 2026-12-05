import { expect, test } from 'vitest'

import { identityFromProfile } from '../lib/decisionIdentity'

test('maps the profile role and preserves only a published ERC-8004 token ID', () => {
  const topic = {
    agent: '0.0.42',
    topicId: '0.0.17',
    source: 'HCS',
    verified: true,
  } as const
  const profile = {
    kind: 'profile',
    v: 1,
    uaid: 'uaid:example',
    role: 'buyer',
  } as const
  expect(identityFromProfile(topic, { ...profile, agentId: '0' })).toEqual({
    ...topic,
    role: 'buyer',
    agentId: '0',
  })
  expect(identityFromProfile(topic, profile)).toEqual({
    ...topic,
    role: 'buyer',
  })
  expect(identityFromProfile(topic)).toEqual(topic)
})
