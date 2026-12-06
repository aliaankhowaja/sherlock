import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { Link } from '../shell/Link'
import { SIcon } from './parts'
import type { SIconName } from './icons'

export interface Primary {
  label: string
  onClick?: () => void
  /** A link instead of a button (client-side navigation). */
  to?: string
  disabled?: boolean
  icon?: SIconName
  arrow?: boolean
}

/** One setup screen: the scrolling body and the footer (Back, a hint, the one primary action). */
export function Frame({ title, sub, dir, back, primary, hint, tight, step, children }: {
  title: ReactNode
  sub?: ReactNode
  dir: number
  back?: () => void
  primary?: Primary
  hint?: string
  tight?: boolean
  step: number
  children: ReactNode
}) {
  const h = useRef<HTMLHeadingElement>(null)
  useEffect(() => h.current?.focus({ preventScroll: true }), [step])
  const inner = primary && (
    <>
      {primary.icon && <SIcon name={primary.icon} />}
      {primary.label}
      {primary.arrow && <SIcon name="next" />}
    </>
  )
  return (
    <>
      <main className="su-main">
        <div className="su-wrap">
          <div className={`su-panel ${tight ? 'su-tight' : ''}`} data-step={step} style={{ '--dir': dir } as CSSProperties}>
            <h1 ref={h} tabIndex={-1}>{title}</h1>
            {sub && <p className="u-sub">{sub}</p>}
            {children}
          </div>
        </div>
      </main>
      <footer className="su-foot">
        <div className="u-in">
          {back && <button className="btn" type="button" onClick={back}><SIcon name="back" />Back</button>}
          <span className="hint" aria-live="polite">{hint}</span>
          {primary && (primary.to
            ? <Link className="btn primary u-big" to={primary.to} onClick={primary.onClick}>{inner}</Link>
            : <button className="btn primary u-big" type="button" disabled={primary.disabled} onClick={primary.onClick}>{inner}</button>)}
        </div>
      </footer>
    </>
  )
}
