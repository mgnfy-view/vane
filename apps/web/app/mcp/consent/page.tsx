import { headers } from 'next/headers'

import { McpConsent } from '../../../components/McpConsent'
import { getMcpAuth } from '../../../lib/mcpAuth'

export const dynamic = 'force-dynamic'

export default async function Page({
  searchParams,
}: PageProps<'/mcp/consent'>) {
  const query = await searchParams
  const settings = await getMcpAuth()
  if (!settings || typeof query.client_id !== 'string')
    return <p className="warning">Start a new MCP login.</p>
  const requestHeaders = await headers()
  const session = await settings.auth.api.getSession({
    headers: requestHeaders,
  })
  const address = session && (await settings.walletAddress(session.user.id))
  if (!address)
    return (
      <p className="warning">
        Start a new MCP login and sign in with your wallet.
      </p>
    )
  const client = await settings.auth.api
    .getOAuthClientPublic({
      headers: requestHeaders,
      query: { client_id: query.client_id },
    })
    .catch(() => undefined)
  const scopes = typeof query.scope === 'string' ? query.scope.split(' ') : []
  return (
    <>
      <header className="pageHeading">
        <h1>Authorize {client?.client_name || 'MCP client'}</h1>
        <p className="figure">{address}</p>
      </header>
      <McpConsent scopes={scopes} />
    </>
  )
}
