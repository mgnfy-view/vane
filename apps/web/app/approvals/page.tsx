import { type Metadata } from 'next'
import { type ReactNode } from 'react'

import { PageBand } from '../../components/PageBand'
import { ApprovalLinkForm } from '../../components/ApprovalLinkForm'

export const metadata: Metadata = { title: 'Approvals' }

export default function Approvals(): ReactNode {
  return (
    <>
      <PageBand
        title="Approvals"
        subtitle="Review transactions your agent asked you to sign."
      />
      <div className="signColumn">
        <ApprovalLinkForm />
      </div>
    </>
  )
}
