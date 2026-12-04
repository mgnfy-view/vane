import { type Metadata } from 'next'
import Link from 'next/link'
import { type ReactNode } from 'react'

import { networks } from '@vane/sdk'

import { ApprovalPanel } from '../../components/ApprovalPanel'
import { StateNotice } from '../../components/StateNotice'
import { approvalLinkSchema } from '../../lib/approvalSchema'
import { verifyApproval } from '../../lib/verifyApproval'
import { webRuntime } from '../../lib/webRuntime'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = {
  title: 'Sign',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

export default async function Sign({
  searchParams,
}: {
  readonly searchParams: Promise<{
    readonly payload?: string | string[]
    readonly signature?: string | string[]
  }>
}): Promise<ReactNode> {
  const query = await searchParams
  return (
    <>
      <Link href="/approvals" className="textLink backLink">
        Approvals <span aria-hidden>→</span>
      </Link>
      <div className="pageHeading">
        <div>
          <h1>Sign</h1>
          <p>
            Review the calls your agent proposed and sign them with the owner
            wallet.
          </p>
        </div>
      </div>
      <Review query={query} />
    </>
  )
}

async function Review({
  query,
}: {
  query: {
    readonly payload?: string | string[]
    readonly signature?: string | string[]
  }
}) {
  if (!query.payload && !query.signature)
    return (
      <StateNotice>
        Open the approval link returned by your Vane MCP client to review its
        transactions here.
      </StateNotice>
    )

  const config = await webRuntime()
  if (config.status !== 'ready' || !config.secret)
    return (
      <StateNotice>
        Approvals are unavailable. Configure the deployment and the shared
        signing secret on the web server.
      </StateNotice>
    )

  try {
    const link = approvalLinkSchema.parse({
      payload: query.payload,
      signature: query.signature,
    })
    const approval = await verifyApproval(config.sdk, config.secret, link)
    return (
      <ApprovalPanel
        key={link.signature}
        approval={approval}
        payload={link.payload}
        signature={link.signature}
        deployment={config.sdk.client.deployment}
        localRpcUrl={config.localRpcUrl}
        explorer={config.localRpcUrl ? undefined : networks.testnet.hashScanUrl}
      />
    )
  } catch {
    return (
      <StateNotice warning>
        This approval could not be verified. Ask the agent for a fresh link.
      </StateNotice>
    )
  }
}
