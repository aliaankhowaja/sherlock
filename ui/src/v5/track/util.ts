import type { MouseEvent } from 'react'
import { navigate } from '../lib/route'

/** The engine on this machine predates the verb the server called. */
export const needsNewerEngine = (e: string | null) => !!e && /invalid choice|unrecognized arguments|unknown (command|verb|subcommand)|no such (command|subcommand)/i.test(e)

/** Short date for a chart axis or a table: "6 Dec". */
export const day = (iso: string | null | undefined) => {
  const t = iso ? new Date(iso) : null
  return t && !Number.isNaN(+t) ? t.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : ''
}


/** Seconds between two ISO times, "9.2 s". */
export function took(a: string, b: string): string {
  const s = (Date.parse(b) - Date.parse(a)) / 1000
  return Number.isFinite(s) && s >= 0 ? `${s.toFixed(1)} s` : ''
}

/** Props that make a whole table row open `to` (the row also holds a real link for keyboards and new tabs). */
export const rowGo = (to: string) => ({
  className: 'clk',
  onClick: (e: MouseEvent) => {
    if (!(e.target as HTMLElement).closest('a,button')) navigate(to)
  },
})

/** What a test was started with, in a few words: the first text values of its input. */
export function inputLabel(input: Record<string, unknown> | null | undefined, max = 70): string {
  const vals = Object.values(input ?? {})
  const s = vals.filter((v) => typeof v === 'string' && v).join(' · ') || (vals.length ? JSON.stringify(input) : '')
  return s.length > max ? `${s.slice(0, max - 1)}…` : s || 'no input'
}

/** Save `body` (JSON text) as a file in the browser. */
export function downloadJson(name: string, body: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([body], { type: 'application/json' }))
  a.download = name
  a.click()
  URL.revokeObjectURL(a.href)
}
