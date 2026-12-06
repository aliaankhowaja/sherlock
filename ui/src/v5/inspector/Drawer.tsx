import { useEffect, useRef, type ReactNode } from 'react'
import { Icon } from '../shell/Icon'
import { kindIcon, kindLabel } from '../shell/icons'
import type { Kind } from '../lib/model'

/**
 * Full agent details: centred over the screen with equal margins (max 1600 px), three columns Input / Agent / Output.
 * Render it inside the screen body (the `Page` body is its positioning parent). Esc closes; Left/Right = previous/next agent.
 */
export function Drawer({ title, kind, chip, controls, banner, input, agent, output, agentSub, onClose, onPrev, onNext }: {
  title: string
  kind?: Kind
  /** A status chip after the title (`<span className="chip cause">Caused it</span>`). */
  chip?: ReactNode
  /** Right side of the header, before the arrows: the This run / Passing run / Diff switch. */
  controls?: ReactNode
  /** Strip under the header (the "In experiment #2 we ..." note). */
  banner?: ReactNode
  input: ReactNode
  agent: ReactNode
  output: ReactNode
  /** Under the Agent column title; default says what the agent's kind does. */
  agentSub?: string
  onClose: () => void
  onPrev?: () => void
  onNext?: () => void
}) {
  const el = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    el.current?.focus()
    return () => opener?.focus?.()
  }, [])
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') onClose()
    const typing = (e.target as HTMLElement).closest('input, textarea, select')
    if (!typing && e.key === 'ArrowLeft') onPrev?.()
    if (!typing && e.key === 'ArrowRight') onNext?.()
  }
  const col = (name: string, sub: string, body: ReactNode) => (
    <section className="dcol">
      <div className="dcol-h"><h3>{name}</h3><span className="dim">{sub}</span></div>
      <div className="dcol-b">{body}</div>
    </section>
  )
  const sub = agentSub ?? (kind === 'llm' ? 'The LLM call it made' : kind === 'tool' ? 'The call it made' : 'The function that ran')
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 30 }}>
      <div className="drawer" ref={el} tabIndex={-1} role="dialog" aria-label={`${title} details`} onKeyDown={key} style={{ outline: 'none' }}>
        <header className="dh">
          <button className="crumb-back" onClick={onClose}><Icon name="chevL" size="xs" />Canvas</button>
          <span className="sep">/</span>
          {kind !== undefined ? <Icon name={kindIcon(kind)} /> : null}
          <span className="nm">{title}</span>
          {kind !== undefined ? <span className="dim">{kindLabel(kind)}</span> : null}
          {chip}
          <span className="grow" />
          {controls}
          <span className="tb-sep" />
          <button className="icon-btn" disabled={!onPrev} aria-label="Previous agent" title="Previous agent  ←" onClick={onPrev}><Icon name="chevL" size="sm" /></button>
          <button className="icon-btn" disabled={!onNext} aria-label="Next agent" title="Next agent  →" onClick={onNext}><Icon name="chevR" size="sm" /></button>
          <button className="icon-btn" aria-label="Close" title="Close  Esc" onClick={onClose}><Icon name="x" size="sm" /></button>
        </header>
        {banner}
        <div className="dcols">
          {col('Input', 'What it received', input)}
          {col('Agent', sub, agent)}
          {col('Output', 'What it produced', output)}
        </div>
      </div>
    </div>
  )
}
