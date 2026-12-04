'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { type ReactNode } from 'react'

const pages = [
  { href: '/', label: 'Home' },
  { href: '/market', label: 'Market' },
  { href: '/approvals', label: 'Approvals' },
]

/** Highlight the relevant area when a user follows a portfolio or signing link. */
export function Navigation(): ReactNode {
  const pathname = usePathname()
  const section =
    pathname === '/sign' || pathname.startsWith('/sign/')
      ? '/approvals'
      : pathname === '/portfolio' || pathname === '/activity'
        ? '/market'
        : pathname

  return (
    <nav aria-label="Main navigation" className="navigation">
      {pages.map(({ href, label }) => (
        <Link
          key={href}
          href={href}
          aria-current={
            pathname === href
              ? 'page'
              : section === href
                ? 'location'
                : undefined
          }
        >
          {label}
        </Link>
      ))}
    </nav>
  )
}
