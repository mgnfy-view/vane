import { type Metadata } from 'next'
import { type ReactNode } from 'react'

import { ApprovalLinkForm } from '../../components/ApprovalLinkForm'

export const metadata: Metadata = { title: 'Approvals' }

export default function Approvals(): ReactNode {
  return (
    <>
      <header className="pageHeading">
        <div>
          <h1>Approvals</h1>
          <p>Review transactions your agent has proposed for your wallet.</p>
        </div>
      </header>
      <ApprovalLinkForm />
    </>
  )
}
