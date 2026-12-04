import { type ReactNode } from 'react'

/** Explain an empty state or an action that needs attention. */
export function StateNotice({
  children,
  warning = false,
}: {
  readonly children: ReactNode
  readonly warning?: boolean
}): ReactNode {
  return (
    <div className={warning ? 'notice noticeWarning' : 'notice'} role="status">
      {children}
    </div>
  )
}
