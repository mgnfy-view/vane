import { type ReactNode } from 'react'

export function PageBand({
  title,
  subtitle,
  children,
}: {
  title: string
  subtitle: string
  children?: ReactNode
}): ReactNode {
  return (
    <header className="pageBand">
      <div className="siteFrame bandInner">
        <div>
          <h1>{title}</h1>
          <p>{subtitle}</p>
        </div>
        {children && <div className="bandFacts">{children}</div>}
      </div>
    </header>
  )
}
