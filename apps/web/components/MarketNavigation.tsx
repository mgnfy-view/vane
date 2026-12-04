import Link from 'next/link'
import { type ReactNode } from 'react'

const pages = [
  { href: '/market', label: 'Offers' },
  { href: '/portfolio', label: 'Portfolio' },
  { href: '/activity', label: 'Agent activity' },
] as const

/** Navigate between public market data, positions, and the activity trail. */
export function MarketNavigation({
  current,
}: {
  readonly current: (typeof pages)[number]['href']
}): ReactNode {
  return (
    <nav className="marketNavigation" aria-label="Market views">
      {pages.map(({ href, label }) => (
        <Link
          key={href}
          href={href}
          aria-current={href === current ? 'page' : undefined}
        >
          {label}
        </Link>
      ))}
    </nav>
  )
}
