import { useState, type ReactNode } from 'react'
import { hl } from '../lib/hl'
import { IC, type SIconName } from './icons'
import { plain } from './logic'


export function SIcon({ name, size = '' }: { name: SIconName; size?: 'sm' | 'xs' | '' }) {
  return <svg className={`i ${size}`.trim()} viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: IC[name] }} />
}

/** Copy `text`; the button says "Copied" for a moment. */
export function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  const copy = () => {
    const ok = () => {
      setDone(true)
      window.setTimeout(() => setDone(false), 1600)
    }
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(ok, ok)
    else ok()
  }
  return (
    <button className="btn sm" type="button" onClick={copy}>
      <SIcon name={done ? 'check' : 'copy'} />
      {done ? 'Copied' : 'Copy'}
    </button>
  )
}

/** A shell command with a copy button. */
export function Cmd({ text }: { text: string }) {
  return (
    <div className="u-cmd">
      <span className="u-p" aria-hidden="true">$</span>
      <code dangerouslySetInnerHTML={{ __html: hl(text, 'shell') }} />
      <CopyButton text={text} />
    </div>
  )
}

export function Snip({ code, lang, label }: { code: string; lang: string; label?: string }) {
  return <pre className="snip" aria-label={label} dangerouslySetInnerHTML={{ __html: hl(code, lang) }} />
}

export function Note({ icon = 'info', tone, children }: { icon?: SIconName; tone?: 'warn' | 'bad'; children: ReactNode }) {
  return (
    <div className={`u-note ${tone === 'warn' ? 'u-warn' : tone === 'bad' ? 'u-bad' : ''}`} role={tone === 'bad' ? 'alert' : undefined}>
      <SIcon name={icon} />
      <div>{children}</div>
    </div>
  )
}

/** Every API failure: what happened in plain words, and what to do. */
export function ErrorNote({ error, extra, own }: { error: string; extra?: ReactNode; own?: boolean }) {
  const p = plain(error, own)
  return (
    <Note icon="alert" tone="bad">
      <p><b>{p.what}</b></p>
      <p className="u-small">{p.fix}</p>
      {extra}
    </Note>
  )
}
