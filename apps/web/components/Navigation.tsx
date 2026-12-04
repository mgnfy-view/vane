'use client'

import { Activity, LayoutGrid, ShieldCheck, WalletCards } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { type ReactNode } from 'react'

const pages = [
  { href: '/', label: 'Market', icon: LayoutGrid },
  { href: '/portfolio', label: 'Portfolio', icon: WalletCards },
  { href: '/activity', label: 'Agent activity', icon: Activity },
  { href: '/sign', label: 'Approvals', icon: ShieldCheck },
]

/** Primary navigation with the active section marked for keyboard and screen readers. */
export function Navigation(): ReactNode {
  const pathname = usePathname()
  return (
    <nav aria-label="Main navigation" className="navigation">
      {pages.map(({ href, label, icon: Icon }) => (
        <Link
          key={href}
          href={href}
          aria-current={pathname === href ? 'page' : undefined}
        >
          <Icon size={17} aria-hidden />
          <span>{label}</span>
        </Link>
      ))}
    </nav>
  )
}
