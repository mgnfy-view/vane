import { type ReactNode } from 'react'

/** Name the table's scrolling region for keyboard and screen reader navigation. */
export function ScrollableTable({
  label,
  children,
}: {
  readonly label: string
  readonly children: ReactNode
}): ReactNode {
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users must be able to scroll the table region.
    <section className="tablePanel" aria-label={label} tabIndex={0}>
      {children}
    </section>
  )
}
