/** A failure in plain words, with the fix. Used wherever an API call fails. */
export function Problem({ what, fix, onRetry }: { what: string; fix: string; onRetry?: () => void }) {
  return (
    <div className="empty-teach pp-err" role="alert">
      <b>{what}</b>
      <p>{fix}</p>
      {onRetry ? <button className="btn sm" onClick={onRetry}>Try again</button> : null}
    </div>
  )
}
