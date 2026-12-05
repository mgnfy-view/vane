/** Standard output prices, converted at 1 USDC = 0.9994 USD. */
export const submissionFeeds = [
  {
    provider: 'Anthropic',
    modelId: 'claude-opus-5-5',
    pricingUrl: 'https://platform.claude.com/docs/en/about-claude/pricing',
    initialPriceUsdc: 20_012_007n,
  },
  {
    provider: 'Anthropic',
    modelId: 'claude-fable-5-2',
    pricingUrl: 'https://platform.claude.com/docs/en/about-claude/pricing',
    initialPriceUsdc: 40_024_014n,
  },
  {
    provider: 'OpenAI',
    modelId: 'gpt-6.2-sol',
    pricingUrl: 'https://developers.openai.com/api/docs/pricing',
    initialPriceUsdc: 10_006_004n,
  },
  {
    provider: 'OpenAI',
    modelId: 'gpt-6.2-astra',
    pricingUrl: 'https://developers.openai.com/api/docs/pricing',
    initialPriceUsdc: 40_024_014n,
  },
] as const
