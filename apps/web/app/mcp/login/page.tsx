import { McpWalletSignIn } from '../../../components/McpWalletSignIn'
import { getMcpAuth } from '../../../lib/mcpAuth'

export const dynamic = 'force-dynamic'

export default async function Page() {
  const settings = await getMcpAuth()
  return (
    <>
      <header className="pageHeading">
        <h1>Connect to Vane</h1>
        <p>
          Sign in with the wallet that owns your policy wallet or underwriting
          vault.
        </p>
      </header>
      {settings ? (
        <McpWalletSignIn
          chainId={settings.chainId}
          resource={settings.resource}
        />
      ) : (
        <p className="warning">MCP sign-in is unavailable.</p>
      )}
    </>
  )
}
