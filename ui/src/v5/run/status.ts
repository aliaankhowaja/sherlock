import { alignSteps, differingKeys, outOf } from '../lib/diff'
import { value, type Data, type RunStep } from '../lib/model'
import type { Chip, CanvasStatus } from '../graph/types'
import type { Diagnosis } from '../lib/api'

export type Mode = 'this' | 'passing' | 'diff'

/** What the diagnosis says, in the four ways it can end. */
export type Verdict =
  | { kind: 'one' | 'both' | 'either'; agents: string[]; by: 'context' | 'output' }
  | { kind: 'canttell'; reason: string; together: string[] | null }

export function verdictOf(d: Diagnosis | null): Verdict | null {
  if (!d) return null
  const s = d.summary
  if (s.status === 'found' && s.minimal_sets.length) {
    const agents = [...new Set(s.minimal_sets.flat())]
    return { kind: s.minimal_sets.length > 1 ? 'either' : s.minimal_sets[0].length > 1 ? 'both' : 'one', agents, by: d.artifact.operator_used ?? 'context' }
  }
  const reason = s.reason_code === 'unrecorded_call' ? 'A replay needed a call that was never recorded, so one fix alone cannot be tested.' : s.reason
  return { kind: 'canttell', reason, together: d.artifact.unverified_sets?.[0] ?? null }
}

export interface Delta {
  path: string
  /** The passing run's value. */
  old?: unknown
  /** This run's value. */
  now?: unknown
}

const isObj = (v: unknown): v is Data => !!v && typeof v === 'object' && !Array.isArray(v)

/** Per-key differences of two outputs, one level into objects (`fees.CS401`). `a` = this run, `b` = the passing run. */
export function deltas(a: Data, b: Data): Delta[] {
  return differingKeys(a, b).flatMap((k) => {
    const x = a[k]
    const y = b[k]
    return isObj(x) && isObj(y) ? differingKeys(x, y).map((s) => ({ path: `${k}.${s}`, old: y[s], now: x[s] })) : [{ path: k, old: y, now: x }]
  })
}

export interface CanvasState {
  statusByNode: Record<string, CanvasStatus>
  chips: Record<string, Chip>
  /** Nodes whose output differs from the passing run. */
  changed: string[]
}

/** Canvas tints and chips for one mode. `failed`: this run's answer is wrong (null = not known). */
export function canvasState(o: { mode: Mode; steps: RunStep[] | null; good: RunStep[] | null; culprits: string[]; agents: string[]; end: string | null; failed: boolean | null }): CanvasState {
  const statusByNode: Record<string, CanvasStatus> = {}
  const chips: Record<string, Chip> = {}
  const changed: string[] = []
  const ran = (list: RunStep[] | null) => new Set(list?.map((s) => s.node))
  if (o.steps && o.good) {
    for (const p of alignSteps(o.steps, o.good)) {
      if (p.failed && p.good && p.outputKeys.length && !changed.includes(p.node)) {
        changed.push(p.node)
        const d = deltas(outOf(p.failed), outOf(p.good))[0]
        if (d) chips[p.node] = { text: `${d.path.split('.').pop()} ${value(d.now, 20, false)}`, was: value(d.old, 20, false), tone: 'chg' }
      }
    }
  }
  const set = o.mode === 'passing' ? ran(o.good) : ran(o.steps)
  const known = o.mode === 'passing' ? o.good : o.steps
  for (const id of o.agents) {
    if (known && !set.has(id)) statusByNode[id] = 'notrun'
    else if (o.mode === 'passing') statusByNode[id] = 'pass'
    else if (o.culprits.includes(id)) statusByNode[id] = 'cause'
    else if (changed.includes(id)) statusByNode[id] = 'changed'
  }
  if (o.end) statusByNode[o.end] = o.mode === 'passing' || o.failed === false ? 'pass' : o.failed ? 'cause' : statusByNode[o.end]
  if (o.mode !== 'diff') return { statusByNode, chips: {}, changed }
  return { statusByNode, chips, changed }
}
