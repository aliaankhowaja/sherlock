// Pure helpers for the details, replay and dock views.
import { deepEqual } from '../../lib/diff'
import type { Data } from '../../lib/model'

export const fmtV = (v: unknown): string =>
  v === undefined ? '(none)' : v === null ? 'null' : typeof v === 'number' ? (Math.abs(v) >= 1000 ? v.toLocaleString('en-US') : String(v)) : typeof v === 'object' ? JSON.stringify(v) : String(v)
export const isLong = (v: unknown) => fmtV(v).length > 44

const isObj = (x: unknown): x is Data => !!x && typeof x === 'object' && !Array.isArray(x)

export interface Change { path: string; old: unknown; new: unknown }

/** Leaf paths where two JSON values differ (`fees.tuition`); arrays of equal length go index by index. */
export function diffPaths(a: unknown, b: unknown, path: string): Change[] {
  if (deepEqual(a, b)) return []
  if (isObj(a) && isObj(b)) return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => diffPaths(a[k], b[k], path ? `${path}.${k}` : k))
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) return a.flatMap((x, i) => diffPaths(x, b[i], `${path}[${i}]`))
  return [{ path, old: a, new: b }]
}

export type View = 'this' | 'passing' | 'diff'

/** First line number of a recorded `lines` field (`"12-30"`, `[12, 30]` or a number). */
export function firstLine(lines: string | number[] | number | null | undefined): number {
  const n = Array.isArray(lines) ? lines[0] : typeof lines === 'string' ? parseInt(lines, 10) : lines
  return Number.isFinite(n) && (n as number) > 0 ? (n as number) : 1
}

/** Line diff by longest common subsequence; huge inputs fall back to remove-all/add-all. */
export function lineDiff(a: string[], b: string[]): ['+' | '-' | ' ', string][] {
  const n = a.length, m = b.length
  if (n * m > 250000) return [...a.map((l) => ['-', l] as ['-', string]), ...b.map((l) => ['+', l] as ['+', string])]
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
  const out: ['+' | '-' | ' ', string][] = []
  let i = 0, j = 0
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { out.push([' ', a[i]]); i++; j++ }
    else if (j >= m || (i < n && dp[i + 1][j] >= dp[i][j + 1])) { out.push(['-', a[i]]); i++ }
    else { out.push(['+', b[j]]); j++ }
  }
  return out
}

