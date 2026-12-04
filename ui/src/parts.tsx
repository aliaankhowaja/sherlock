import type { ReactNode } from 'react'
import { navigate } from './route'

export function ErrorBanner({ message, hint }: { message: string; hint?: string }) {
  return (
    <div className="banner banner-error" role="alert">
      <div>{message}</div>
      {hint && <div className="banner-hint">{hint}</div>}
    </div>
  )
}

/** In-app link: real href (so it can be copied or opened in a tab), no page reload on click. */
export function Link({
  to,
  children,
  className,
}: {
  to: string
  children: ReactNode
  className?: string
}) {
  return (
    <a
      href={to}
      className={className}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
        e.preventDefault()
        navigate(to)
      }}
    >
      {children}
    </a>
  )
}
