// Turns the experiments of a diagnosis (trials + the real steps of each forked run) into replay frames.
import { deepEqual, differingKeys, outOf } from '../../lib/diff'
import { humanize } from '../../lib/format'
import { diffPaths, fmtV } from '../details/util'
import type { RunStep } from '../../lib/model'
import type { TrialRow } from '../../lib/api'
import type { ReplayFrame } from './Replay'

export interface TrialData {
  row: TrialRow
  /** The engine's one-line reason for the verdict. */
  reason?: string
  /** Steps of the forked run; null when the LangGraph server no longer has it (or there was no fork). */
  steps: RunStep[] | null
}

/** A frame plus what the inspector needs to show real values at that frame. */
export interface FullFrame extends ReplayFrame {
  label: TrialRow['label']
  /** Steps of this experiment that were put back or changed, in order. */
  rel: RunStep[]
  /** Position of this frame's step in `rel`; -1 for a trial with no steps to show. */
  at: number
  /** Every step of the forked run. */
  fork: RunStep[]
  /** The failing run's step per node, to show what was not touched yet. */
  failed: Record<string, RunStep>
}

const short = (v: unknown, max = 26) => {
  const s = fmtV(v)
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}

/** Two values as short texts; long strings show the stretch where they start to differ (`…PKR 54,000…`). */
const snip = (a: unknown, b: unknown): [string, string] => {
  if (typeof a !== 'string' || typeof b !== 'string' || (a.length <= 26 && b.length <= 26)) return [short(a), short(b)]
  let p = 0
  while (p < a.length && a[p] === b[p]) p++
  const from = Math.max(0, p - 8)
  const cut = (s: string) => `${from ? '…' : ''}${s.slice(from, from + 24)}${s.length > from + 24 ? '…' : ''}`
  return [cut(a), cut(b)]
}

const VERDICT: Record<TrialRow['label'], string> = {
  fixes: 'The answer is right again',
  partly_helps: 'The answer got better but is still not right',
  does_not_help: 'The answer is still wrong',
  cannot_say: "Sherlock can't tell from this experiment",
}

const list = (ids: string[]) => ids.map(humanize).join(' and ')

export function buildFrames(trials: TrialData[], failedSteps: RunStep[], endId: string | null): FullFrame[] {
  const failed: Record<string, RunStep> = {}
  for (const s of failedSteps) failed[s.node] ??= s
  const frames: FullFrame[] = []

  for (const t of trials) {
    const { row } = t
    const restored = row.restored
    const base = { trial: row.n, restored, label: row.label, failed, fork: t.steps ?? [] }
    const end: Record<string, 'cause' | 'pass'> = endId ? { [endId]: row.label === 'fixes' ? 'pass' : 'cause' } : {}
    const rel = (t.steps ?? []).filter((s) => {
      const f = failed[s.node]
      return restored.includes(s.node) || !f || !deepEqual(outOf(s), outOf(f))
    })
    if (!rel.length) {
      const why = t.steps === null
        ? row.fork_thread ? "The LangGraph server no longer has this experiment's run, so its steps can't be shown." : (t.reason ?? "It can't be replayed offline without a live call.")
        : 'Nothing downstream changed.'
      frames.push({
        ...base, step: 1, total: 1, rel, at: -1, chips: [],
        caption: `Experiment ${row.n}: put back ${list(restored)} from the passing run. ${why} ${VERDICT[row.label]}.`,
        statusByNode: { ...Object.fromEntries(restored.map((n) => [n, 'pass' as const])), ...end },
      })
      continue
    }
    rel.forEach((s, i) => {
      const last = i === rel.length - 1
      const final = last && row.label === 'fixes'
      const statusByNode: ReplayFrame['statusByNode'] = {}
      const chips: ReplayFrame['chips'] = []
      rel.slice(0, i + 1).forEach((r) => {
        statusByNode[r.node] = final && restored.includes(r.node) ? 'cause' : restored.includes(r.node) ? 'pass' : 'changed'
        const out = outOf(r)
        const fo = failed[r.node] ? outOf(failed[r.node]) : null
        const key = differingKeys(out, fo)[0] ?? Object.keys(out)[0]
        if (key !== undefined) {
          // A changed map shows its first changed leaf (`fees.CS310 18,000`), not the whole map.
          const leaf = fo ? diffPaths(fo[key], out[key], key)[0] : undefined
          if (r.error) chips.push({ node: r.node, key: 'error', value: short(r.error) })
          else if (leaf) { const [now, was] = snip(leaf.new, leaf.old); chips.push({ node: r.node, key: leaf.path, value: now, ...(leaf.old === undefined ? {} : { was }), tone: 'ok' }) }
          else chips.push({ node: r.node, key, value: short(out[key]) })
        }
      })
      if (last) Object.assign(statusByNode, end)
      const next = rel[i + 1] ? humanize(rel[i + 1].node) : 'the answer'
      const c = chips.find((x) => x.node === s.node)
      const val = c ? (c.value.includes('…') ? ` a different ${c.key}` : ` ${c.key} ${c.value}`) : ''
      const act = restored.includes(s.node)
        ? `put back ${humanize(s.node)} from the passing run${val ? ` (returns${val})` : ''}; its output flows on to ${next}.`
        : s.error ? `${humanize(s.node)} could not run again: ${short(s.error, 90)}.`
        : `${humanize(s.node)} runs again${val ? ` and returns${val}${c?.was && c.was.length <= 16 ? ` (was ${c.was})` : ''}` : ''}; the result flows on to ${next}.`
      const tail = last ? ` ${VERDICT[row.label]}${row.label === 'fixes' ? `, so putting back ${list(restored)} is enough to fix it` : ''}.` : ''
      frames.push({ ...base, step: i + 1, total: rel.length, rel, at: i, chips, statusByNode, caption: `Experiment ${row.n}: ${act}${tail}` })
    })
  }
  return frames
}
