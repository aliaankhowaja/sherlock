import { useEffect, useRef, useState, type ReactNode } from 'react'
import { upstream } from '../lib/api'
import { Icon } from '../shell/Icon'
import { needsNewerEngine } from './util'
import './track.css'

/** Title, one-line purpose, optional actions: the head of every track page (prototype `pageHead`). */
export function Head({ title, purpose, right }: { title: ReactNode; purpose: ReactNode; right?: ReactNode }) {
  return (
    <header className="page-h">
      <div className="ph-row">
        <div>
          <h1>{title}</h1>
          <p className="purpose">{purpose}</p>
        </div>
        <div className="ph-r">{right}</div>
      </div>
    </header>
  )
}

/** An empty state that says what to do next. */
export function Teach({ title, children, cta }: { title: string; children: ReactNode; cta?: ReactNode }) {
  return (
    <div className="teach">
      <div className="teach-ic"><Icon name="compass" /></div>
      <div>
        <div className="tt">{title}</div>
        <p>{children}</p>
        {cta}
      </div>
    </div>
  )
}


/** Loading / error wrapper for one `useJson` result. */
export function Async({ error, loading, children }: { error: string | null; loading: boolean; children: ReactNode }) {
  if (error) {
    return needsNewerEngine(error) ? (
      <section className="card"><Teach title="This needs a newer engine">The Sherlock engine (<code className="mono">sherlock-rec</code>) installed here does not have this command yet. Install a newer one and reload. ({error})</Teach></section>
    ) : (
      <section className="card"><Teach title="Could not load this">{upstream(error)}</Teach></section>
    )
  }
  if (loading) return <p className="dim pad0" role="status">Loading…</p>
  return <>{children}</>
}

/** Copy to the clipboard; falls back to the old way where the page may not use the clipboard API (plain http, no permission). */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    /* try the old way */
  }
  const opener = document.activeElement as HTMLElement | null
  const box = document.createElement('textarea')
  box.value = text
  box.style.position = 'fixed'
  box.style.opacity = '0'
  document.body.append(box)
  box.select()
  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    box.remove()
    opener?.focus()
  }
}

/** Copy `text`; the label flips to "Copied" (or "Copy failed") for a moment. */
export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [state, setState] = useState<'copied' | 'failed' | null>(null)
  useEffect(() => {
    if (!state) return
    const t = setTimeout(() => setState(null), 1500)
    return () => clearTimeout(t)
  }, [state])
  return (
    <button className="btn sm" type="button" onClick={() => void copyText(text).then((ok) => setState(ok ? 'copied' : 'failed'))}>
      <Icon name={state === 'copied' ? 'check' : 'copy'} size="xs" />
      <span role="status">{state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : label}</span>
    </button>
  )
}

/** A modal dialog: Tab stays inside, Esc closes, focus goes back to whatever opened it. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    box.current?.querySelector<HTMLElement>('[data-autofocus], select, button')?.focus()
    return () => opener?.focus()
  }, [])
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      onClose()
    }
    if (e.key !== 'Tab') return
    const f = [...box.current!.querySelectorAll<HTMLElement>('button:not([disabled]), select:not([disabled])')]
    const i = f.indexOf(document.activeElement as HTMLElement)
    if (e.shiftKey ? i <= 0 : i === f.length - 1) {
      e.preventDefault()
      f[e.shiftKey ? f.length - 1 : 0]?.focus()
    }
  }
  return (
    <div className="dialog" onKeyDown={key}>
      <div className="scrim" onClick={onClose} />
      <div className="dbox" role="alertdialog" aria-modal="true" aria-label={title} ref={box}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  )
}

/** The cause chip(s) of a diagnosis: first agent of the first minimal set, "+n" for the rest. */
export function CauseChip({ sets, status }: { sets: string[][]; status: string }) {
  const agents = [...new Set(sets.flat())]
  if (status !== 'found' || !agents.length) return <span className="chip unknown">Can't tell</span>
  return (
    <>
      <span className="chip">{agents[0]}</span>
      {agents.length > 1 ? <span className="more">+{agents.length - 1}</span> : null}
    </>
  )
}

