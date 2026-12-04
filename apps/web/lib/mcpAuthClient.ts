import { oauthProviderClient } from '@better-auth/oauth-provider/client'
import { createAuthClient } from 'better-auth/client'
import { siweClient } from 'better-auth/client/plugins'

/** Submit consent for Better Auth's signed OAuth request. */
export const mcpAuthClient = createAuthClient({
  plugins: [oauthProviderClient()],
})

/** Establish the browser's wallet session using the SIWE endpoints. */
export const walletAuthClient = createAuthClient({
  plugins: [siweClient()],
})
