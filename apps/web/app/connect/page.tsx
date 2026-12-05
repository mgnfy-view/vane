import { type Metadata } from 'next'

import Link from 'next/link'
import { PageBand } from '../../components/PageBand'
import { ClientSetup } from '../../components/ClientSetup'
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
      <PageBand
        title="Connect your agent"
        subtitle="Four steps, one endpoint. Your agent only acts within limits you set onchain."
      />
      <div className="connectLayout">
        <aside className="panel connectNeeds">
          <h3>What you need</h3>
          <dl>
            <dt>An MCP client</dt>
            <dd>Claude Code, Claude Desktop or Codex.</dd>
            <dt>
              A wallet{' '}
              {process.env.VANE_ENV === 'local'
                ? 'on the local fork'
                : 'on Hedera Testnet'}
            </dt>
            <dd>
              Chain {process.env.VANE_ENV === 'local' ? '31337' : '296'} in your
              browser wallet.
            </dd>
            {process.env.VANE_ENV === 'local' ? (
              <>
                <dt>Local gas and USDC</dt>
                <dd>Fund your wallet using Dev tools.</dd>
              </>
            ) : (
              <>
                <dt>Testnet HBAR</dt>
                <dd>
                  For gas.{' '}
                  <a href="https://portal.hedera.com/faucet">Hedera faucet ↗</a>
                </dd>
                <dt>Testnet USDC</dt>
                <dd>
                  For premiums or collateral.{' '}
                  <a href="https://faucet.circle.com/">Circle faucet ↗</a>
                </dd>
              </>
            )}
          </dl>
        </aside>
        <div className="connectSteps">
          <section>
            <h2>
              <b>01</b> Add the MCP endpoint
            </h2>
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
            {url && <ClientSetup endpoint={endpoint} />}
          </section>
          <section>
            <h2>
              <b>02</b> Sign in and pick a role
            </h2>
            <p>
              Sign in with your owner wallet and choose the role requested by
              your client.{' '}
              <Link className="textLink" href="/mcp/login">
                See the sign-in page →
              </Link>
            </p>
            <div className="rolePair">
              <div className="panel">
                <strong>Buyer</strong>
                <p>Insure your model bill.</p>
              </div>
              <div className="panel">
                <strong>Underwriter</strong>
                <p>Sell insurance from your vault.</p>
              </div>
            </div>
          </section>
          <section>
            <h2>
              <b>03</b> Load the playbook
            </h2>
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
              To publish decisions, set up and fund the role’s delegate, then
              call <code>setup_agent_identity</code> and sign the identity
              approval if prompted.
            </p>
          </section>
          <section>
            <h2>
              <b>04</b> Try a first prompt
            </h2>
            <div className="panel promptBand">
              <p>{buyerPrompt}</p>
              <CopyPrompt prompt={buyerPrompt} label="Copy prompt" />
            </div>
          </section>
        </div>
      </div>
    </>
  )
}
