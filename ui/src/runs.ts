import type { Summary } from './api'
import { setText } from './terms'

/** One row of `GET /api/runs/summary`. `outcome` is the check result; null when the check could not be run. */
export interface RunSummary {
  thread_id: string
  assistant_id: string | null
  graph_id: string | null
  created_at: string | null
  status: string | null
  input: Record<string, unknown>
  outcome: 'pass' | 'fail' | 'error' | 'no_output' | null
  /** The state key the team's check reads, when the check ran. */
  output_key: string | null
  /** The intake kind when the engineer marked this run's answer wrong, else null. */
  marked_wrong: 'wrong' | 'expected' | 'check' | null
  failed: string[]
}

export type RunStatus = 'failed' | 'marked' | 'passed' | 'crashed' | 'unchecked'

export const STATUS_TEXT: Record<RunStatus, string> = {
  failed: 'Failed',
  marked: 'Marked wrong',
  passed: 'Passed',
  crashed: 'Crashed',
  unchecked: 'Not checked',
}

export const STATUS_TAG: Record<RunStatus, string> = { failed: 'tag-fail', marked: 'tag-fail', crashed: 'tag-fail', passed: 'tag-pass', unchecked: 'tag-unk' }

/** "5 min ago", "3 h ago", "2 d ago". Callers put the exact time in a `title`. */
export function ago(iso: string | null | undefined): string {
  const t = iso ? Date.parse(iso) : NaN
  if (Number.isNaN(t)) return ''
  const s = Math.max(0, (Date.now() - t) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return `${Math.floor(s / 86400)} d ago`
}

/** A diagnosed run failed its check, whatever the check run says. A run marked wrong by the engineer is "marked" until its check fails. */
export function statusOf(r: RunSummary, diagnosed: boolean): RunStatus {
  if (diagnosed || r.outcome === 'fail' || r.outcome === 'no_output') return 'failed'
  if (r.outcome === 'error' || r.status === 'error') return 'crashed'
  if (r.marked_wrong) return 'marked'
  if (r.outcome === 'pass') return 'passed'
  return 'unchecked'
}

/** The run's input as one line: the value itself when there is one field, else `key: value` pairs. */
export function questionOf(r: RunSummary): string {
  const text = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v))
  const entries = Object.entries(r.input).sort((a, b) => text(a[1]).length - text(b[1]).length) // short ids first, long text last
  if (entries.length === 0) return ''
  if (entries.length === 1) return text(entries[0][1])
  return entries.map(([k, v]) => `${k}: ${text(v)}`).join(' · ')
}

/** The failed check in one line. */
export function wentWrong(r: RunSummary, status: RunStatus): string {
  if (status === 'crashed') return 'The run crashed before it gave an answer'
  if (status === 'marked') return 'You marked the answer as wrong'
  if (r.outcome === 'no_output') return 'The run finished without an answer'
  if (r.failed.length > 0) return r.failed.length > 1 ? `${r.failed[0]} (+${r.failed.length - 1} more)` : r.failed[0]
  return status === 'failed' ? 'Failed its check' : ''
}

/** Failures first, then newest first. */
export function byFailureThenNewest(a: { status: RunStatus; run: RunSummary }, b: { status: RunStatus; run: RunSummary }): number {
  const rank = (s: RunStatus) => (s === 'failed' || s === 'marked' || s === 'crashed' ? 0 : s === 'unchecked' ? 1 : 2)
  return rank(a.status) - rank(b.status) || (b.run.created_at ?? '').localeCompare(a.run.created_at ?? '')
}

/** A passing run of the same team to compare with: the newest one on the same input, else the newest one. */
export function suggestedGood(failed: RunSummary, all: RunSummary[]): RunSummary | undefined {
  const passing = all
    .filter((r) => r.outcome === 'pass' && r.assistant_id === failed.assistant_id && r.thread_id !== failed.thread_id)
    .sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''))
  const same = JSON.stringify(failed.input)
  return passing.find((r) => JSON.stringify(r.input) === same) ?? passing[0]
}

/** Which agents the diagnosis blames, in the words of `setText`. */
export function causeOf(s: Summary | undefined): string {
  if (!s) return 'not diagnosed'
  return s.status === 'found' && s.minimal_sets.length > 0 ? setText(s.minimal_sets) : 'cannot say'
}
