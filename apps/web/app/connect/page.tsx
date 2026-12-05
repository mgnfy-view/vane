import { type Metadata } from 'next'

import { CopyPrompt } from '../../components/CopyPrompt'
import { StateNotice } from '../../components/StateNotice'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Connect your agent' }

const buyerPrompt =
  "Use vane-buyer to protect next month's bill for ___ units of <model> with a ___ USDC budget."

export default function Connect() {
  const origin = URL.parse(process.env.VANE_PUBLIC_ORIGIN ?? '')
  const url =
    origin && ['https:', 'http:'].includes(origin.protocol)
      ? new URL('/api/mcp', origin.origin).href
      : undefined
  const endpoint = url ?? 'https://<vane-host>/api/mcp'

  return (
    <>
      <header className="pageHeading">
        <div>
          <h1>Connect your agent</h1>
          <p>
            Connect an MCP client, sign in with your wallet, and choose a buyer
            or seller role.
          </p>
        </div>
      </header>
      <section className="panel connectPanel">
        <h2>MCP endpoint</h2>
        {url ? (
          <div className="copyRow">
            <code>{url}</code>
            <CopyPrompt prompt={url} label="Copy MCP URL" />
          </div>
        ) : (
          <StateNotice>
            The hosted MCP endpoint is awaiting configuration.
          </StateNotice>
        )}
      </section>
      <section className="section connectGrid">
        <div className="panel connectPanel">
          <h2>Claude Code</h2>
          <pre>{`claude mcp add --transport http vane "${endpoint}"`}</pre>
          <p>
            Open <code>/mcp</code> and authenticate Vane.
          </p>
        </div>
        <div className="panel connectPanel">
          <h2>Claude Desktop</h2>
          <p>
            Open <strong>Customize → Connectors → Add custom connector</strong>{' '}
            and enter the MCP URL for the hosted app. Select OAuth and connect.
          </p>
          <pre>{endpoint}</pre>
        </div>
        <div className="panel connectPanel">
          <h2>Codex</h2>
          <p>
            Add these entries to <code>config.toml</code>, then run{' '}
            <code>codex mcp login vane-buyer</code> or{' '}
            <code>codex mcp login vane-seller</code>.
          </p>
          <pre>{`[mcp_servers.vane-buyer]
url = "${endpoint}"
scopes = ["vane", "vane:buyer", "offline_access"]

[mcp_servers.vane-seller]
url = "${endpoint}"
scopes = ["vane", "vane:underwriter", "offline_access"]`}</pre>
        </div>
      </section>
      <section className="section panel connectPanel">
        <h2>Load a playbook</h2>
        <p>
          Ask your client to call <code>get_status</code> and{' '}
          <code>get_playbook</code>. To install a skill locally, copy the
          matching skill folder into <code>.claude/skills/</code> or{' '}
          <code>.agents/skills/</code> in your client workspace.
        </p>
        <div className="decisionLinks">
          <a
            className="textLink"
            href="https://github.com/mgnfy-view/vane/tree/main/packages/skills/vane-buyer"
          >
            vane-buyer ↗
          </a>
          <a
            className="textLink"
            href="https://github.com/mgnfy-view/vane/tree/main/packages/skills/vane-seller"
          >
            vane-seller ↗
          </a>
        </div>
        <p>
          To publish decisions, set up and fund the role’s delegate, then call{' '}
          <code>setup_agent_identity</code> and sign the identity approval if
          prompted.
        </p>
        <h3>Try a first prompt</h3>
        <div className="copyRow">
          <p>{buyerPrompt}</p>
          <CopyPrompt prompt={buyerPrompt} label="Copy prompt" />
        </div>
      </section>
    </>
  )
}
