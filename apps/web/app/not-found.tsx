import Link from 'next/link'
import { type ReactNode } from 'react'

export default function NotFound(): ReactNode {
  return (
    <>
      <header className="pageHeading">
        <div>
          <h1>Page not found</h1>
          <p>Return home to find the market or review an approval.</p>
        </div>
      </header>
      <Link href="/" className="button buttonPrimary">
        Return home <span aria-hidden>→</span>
      </Link>
    </>
  )
}
