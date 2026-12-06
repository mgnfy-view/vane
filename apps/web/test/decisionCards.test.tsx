import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'

import { DecisionCards } from '../components/DecisionCards'
import { type AgentDecision } from '../lib/agentDecisions'

vi.mock('server-only', () => ({}))

const entry: AgentDecision = {
  agent: '0.0.1',
  sequence: 2n,
  timestamp: '10',
  verified: false,
  topicId: 'local:fixture',
  source: 'Local trail',
  role: 'buyer',
  message: {
    v: 1,
    role: 'buyer',
    uaid: 'buyer',
    kind: 'buy',
    epoch: 0n,
    summary: 'See https://example.org/pricing. Prices changed.',
    data: {
      modelId: 'claude-opus-5-5',
      f: [['12000000', 10000]],
      c: { k: 'single', u: '50', p: '10', e: '15', w: '100', s: '200' },
    },
  },
}

test('home shows the executed quantity and model, inline figures and a linked citation', () => {
  const html = renderToStaticMarkup(
    <DecisionCards
      home
      entries={[entry]}
      links={undefined}
      notice={undefined}
    />,
  )
  expect(html).toContain('Bought 50 units of claude-opus-5-5')
  expect(html).toContain('Forecast average price')
  expect(html).not.toContain('<details')
  expect(html).toContain('href="https://example.org/pricing"')
  expect(html).toContain('Source ↗</a>. Prices changed.')
  expect(html).toContain('Read the full decision →')
})

test('activity keeps figures expandable and renders a skip without model metadata', () => {
  const skip = {
    ...entry,
    message: { ...entry.message, kind: 'skip' as const, data: undefined },
  }
  const html = renderToStaticMarkup(
    <DecisionCards
      entries={[entry, skip]}
      links={undefined}
      notice={undefined}
    />,
  )
  expect(html).toContain('<details')
  expect(html).toContain('Skipped cover')
  expect(html).not.toContain('Read the full decision')
})
