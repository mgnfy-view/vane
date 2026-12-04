import { type Metadata } from 'next'
import Link from 'next/link'
import { type ReactNode } from 'react'

import { createApprovalStore } from '@vane/mcp/shared'
import { networks } from '@vane/sdk'

import { ApprovalPanel } from '../../../components/ApprovalPanel'
import { StateNotice } from '../../../components/StateNotice'
import { approvalIdSchema } from '../../../lib/approvalSchema'
import { verifyApproval } from '../../../lib/verifyApproval'
import { webDatabase } from '../../../lib/webDatabase'
import { webRuntime } from '../../../lib/webRuntime'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = {
  title: 'Sign',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

export default async function Sign({
  params,
}: PageProps<'/sign/[approvalId]'>): Promise<ReactNode> {
  const { approvalId } = await params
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
      <Review approvalId={approvalId} />
    </>
  )
}

async function Review({ approvalId }: { readonly approvalId: string }) {
  if (!approvalIdSchema.safeParse(approvalId).success)
    return <MissingApproval />
  const config = await webRuntime()
  if (config.status !== 'ready' || !config.secret)
    return (
      <StateNotice>Approvals are unavailable in this deployment.</StateNotice>
    )

  try {
    const pool = await webDatabase()
    if (!pool)
      return (
        <StateNotice>Approvals are unavailable in this deployment.</StateNotice>
      )
    const signed = await createApprovalStore(pool).get(approvalId)
    if (!signed) return <MissingApproval />
    const approval = await verifyApproval(config.sdk, config.secret, signed)
    return (
      <ApprovalPanel
        key={approvalId}
        approval={approval}
        approvalId={approvalId}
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

function MissingApproval() {
  return (
    <StateNotice warning>
      This approval was not found or has expired. Ask the agent for a fresh
      link.
    </StateNotice>
  )
}
