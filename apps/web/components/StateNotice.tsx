import { Info } from 'lucide-react'
import { type ReactNode } from 'react'

/** Explain an empty or unavailable view. */
export function StateNotice({
  children,
}: {
  readonly children: ReactNode
}): ReactNode {
  return (
    <div className="notice" role="status">
      <Info size={17} aria-hidden />
      <div>{children}</div>
    </div>
  )
}
