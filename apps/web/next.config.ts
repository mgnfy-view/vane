import { type NextConfig } from 'next'
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants'

function configure(phase: string): NextConfig {
  const instance = process.env.VANE_DEV_INSTANCE
  const isolated =
    phase === PHASE_DEVELOPMENT_SERVER &&
    instance !== undefined &&
    /^[a-f0-9]{16}$/.test(instance)

  return {
    agentRules: false,
    devIndicators: false,
    experimental: { agentUpgrade: false },
    // Approval URLs include a signed request in the query string.
    logging: {
      incomingRequests: {
        ignore: [
          /^\/sign(?:[/?]|$)/,
          /^\/mcp\/(?:login|consent)(?:[/?]|$)/,
          /^\/api\/auth(?:[/?]|$)/,
        ],
      },
    },
    serverExternalPackages: ['@vane/mcp'],
    transpilePackages: ['@vane/sdk'],
    // Multiple Vane environments may run from one checkout.
    ...(isolated
      ? {
          distDir: `.next/vane-${instance}`,
          typescript: { tsconfigPath: `.vane-${instance}.tsconfig.json` },
        }
      : {}),
  }
}

export default configure
