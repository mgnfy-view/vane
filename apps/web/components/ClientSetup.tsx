'use client'
import { type ReactNode, useState } from 'react'

const clients = ['Claude Code', 'Claude Desktop', 'Codex'] as const
export function ClientSetup({ endpoint }: { endpoint: string }): ReactNode {
  const [active, setActive] = useState<(typeof clients)[number]>('Claude Code')
  return (
    <div className="clientSetup">
      <fieldset className="modelTabs clientChoices">
        <legend className="srOnly">MCP client</legend>
        {clients.map((client) => (
          <button
            type="button"
            className="button"
            aria-pressed={client === active}
            key={client}
            onClick={() => setActive(client)}
          >
            {client}
          </button>
        ))}
      </fieldset>
      {active === 'Claude Code' && (
        <div className="panel connectPanel">
          <pre>{`claude mcp add --transport http vane "${endpoint}"`}</pre>
          <p>
            Open <code>/mcp</code> and authenticate Vane.
          </p>
        </div>
      )}
      {active === 'Claude Desktop' && (
        <div className="panel connectPanel">
          <p>
            Open <strong>Customize → Connectors → Add custom connector</strong>{' '}
            and enter the MCP URL for the hosted app. Select OAuth and connect.
          </p>
          <pre>{endpoint}</pre>
        </div>
      )}
      {active === 'Codex' && (
        <div className="panel connectPanel">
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
      )}
    </div>
  )
}
