import { headers } from 'next/headers'
import { PageBand } from '../../../components/PageBand'
import { McpWalletSignIn } from '../../../components/McpWalletSignIn'
import { getMcpAuth } from '../../../lib/mcpAuth'

export const dynamic = 'force-dynamic'

export default async function Page({ searchParams }: PageProps<'/mcp/login'>) {
  const settings = await getMcpAuth()
  const { client_id: clientId } = await searchParams
  const client =
    settings && typeof clientId === 'string'
      ? await settings.auth.api
          .getOAuthClientPublic({
            headers: await headers(),
            query: { client_id: clientId },
          })
          .catch(() => undefined)
      : undefined
  return (
    <>
      <PageBand
        title="Connect to Vane"
        subtitle={`${client?.client_name || 'Your MCP client'} is asking to act for your wallet.`}
      />
      <div className="authColumn">
        {settings ? (
          <McpWalletSignIn
            chainId={settings.chainId}
            resource={settings.resource}
          />
        ) : (
          <p className="warning">MCP sign-in is unavailable.</p>
        )}
      </div>
    </>
  )
}
