/** A failure in plain words, with the fix. Used wherever an API call fails. */
import type { ReactNode } from 'react'

export function Problem({ what, fix, onRetry, children }: { what: string; fix: string; onRetry?: () => void; children?: ReactNode }) {
  return (
    <div className="empty-teach pp-err" role="alert">
      <b>{what}</b>
      <p>{fix}</p>
      {children}
      {onRetry ? <button className="btn sm" onClick={onRetry}>Try again</button> : null}
    </div>
  )
}
