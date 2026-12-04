import { type NextConfig } from 'next'

const config: NextConfig = {
  devIndicators: false,
  serverExternalPackages: ['@vane/mcp'],
  transpilePackages: ['@vane/sdk'],
}

export default config
