/** 1840 -> "1.84 s", 96 -> "96 ms". Null/undefined -> "". */
export function fmtMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return ''
  return ms >= 1000 ? `${(ms / 1000).toFixed(2).replace(/\.?0+$/, '')} s` : `${Math.round(ms)} ms`
}

/** "3 min ago" style age of an ISO time. */
export function ago(iso: string | null | undefined): string {
  const t = iso ? Date.parse(iso) : NaN
  if (Number.isNaN(t)) return ''
  const s = Math.max(0, (Date.now() - t) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return `${Math.floor(s / 86400)} d ago`
}

/** "fee_calculator" -> "Fee calculator". Ids stay the truth; this is only the default display name. */
export function humanize(id: string): string {
  const s = id.replace(/[_-]+/g, ' ').trim()
  return s ? s[0].toUpperCase() + s.slice(1) : id
}

/** A git commit as the usual 7 characters; "–" when the session did not run inside a git checkout. */
export function shortSha(sha: string | null | undefined): string {
  return sha ? sha.slice(0, 7) : '–'
}
