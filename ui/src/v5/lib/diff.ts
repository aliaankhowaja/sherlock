import type { Data, RunStep } from './model'

/** Deep equality for JSON data. Object key order does not matter. */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  if (ka.length !== kb.length) return false
  return ka.every((k) => k in b && deepEqual((a as Data)[k], (b as Data)[k]))
}

/** Keys whose values differ between two key/value maps, in the order they first appear. */
export function differingKeys(a: Data | null | undefined, b: Data | null | undefined): string[] {
  return [...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])].filter((k) => !deepEqual(a?.[k], b?.[k]))
}

/** One row of the comparison: the nth run of a node in this run and in the passing run. */
export interface Pair {
  node: string
  /** 1-based: the nth time this node ran. */
  occurrence: number
  failed?: RunStep
  good?: RunStep
  inputKeys: string[]
  outputKeys: string[]
  /** The step is in only one run, or its output differs. */
  differs: boolean
}

/** A step's output as one map; an error shows up as an `error` key. */
export const outOf = (s: RunStep): Data => (s.error ? { ...s.output, error: s.error } : (s.output ?? {}))

/** The JSON text of `data[k]`, or undefined when the key is absent. */
export const textOf = (data: Data | null | undefined, k: string): string | undefined => (data && k in data ? (JSON.stringify(data[k]) ?? 'null') : undefined)

/** Match steps by node name and occurrence index. Keeps this run's order; passing-run-only steps follow the step that preceded them there. */
export function alignSteps(failed: RunStep[], good: RunStep[]): Pair[] {
  const seen = new Map<string, number>()
  const key = (s: RunStep) => {
    const n = (seen.get(s.node) ?? 0) + 1
    seen.set(s.node, n)
    return `${s.node}\0${n}`
  }
  const goodByKey = new Map<string, RunStep>()
  const goodKeys = good.map((s) => { const k = key(s); goodByKey.set(k, s); return k })
  seen.clear()

  const pairs: Pair[] = []
  const byKey = new Map<string, Pair>()
  for (const f of failed) {
    const k = key(f)
    const g = goodByKey.get(k)
    const inputKeys = g ? differingKeys(f.input, g.input) : []
    const outputKeys = g ? differingKeys(outOf(f), outOf(g)) : []
    const p: Pair = { node: f.node, occurrence: Number(k.split('\0')[1]), failed: f, good: g, inputKeys, outputKeys, differs: !g || outputKeys.length > 0 }
    pairs.push(p)
    byKey.set(k, p)
  }
  let anchor: Pair | undefined
  good.forEach((g, i) => {
    const k = goodKeys[i]
    const hit = byKey.get(k)
    if (hit) { anchor = hit; return }
    const p: Pair = { node: g.node, occurrence: Number(k.split('\0')[1]), good: g, inputKeys: [], outputKeys: [], differs: true }
    pairs.splice(anchor ? pairs.indexOf(anchor) + 1 : 0, 0, p)
    anchor = p
  })
  return pairs
}

/** Row id: the node and which run of it this is. The same id goes in the URL (`?step=`). */
export const pairId = (p: Pair) => `${p.node}.${p.occurrence}`
/** Step number of a row: its position in this run, or in the passing run if only that has it. */
export const pairStep = (p: Pair) => (p.failed ?? p.good)!.index

export interface FirstDifference {
  pair: Pair
  node: string
  occurrence: number
  /** Step number (position in the run), from this run, or from the passing run if the step is only there. */
  step: number
  where: 'output' | 'only-failed' | 'only-good'
  /** The first output key that differs; absent when the step is in only one run. */
  key?: string
  failedValue?: unknown
  goodValue?: unknown
}

/** The first aligned step, in execution order, whose output differs or which exists in only one run. The `__start__` input is not a step, and a passing run with no steps gives nothing to differ from. */
export function firstDifference(pairs: Pair[]): FirstDifference | null {
  const steps = pairs.filter((p) => p.node !== '__start__')
  if (!steps.some((p) => p.good)) return null
  const pair = steps.find((p) => p.differs)
  if (!pair) return null
  const base = { pair, node: pair.node, occurrence: pair.occurrence, step: pairStep(pair) }
  if (!pair.good) return { ...base, where: 'only-failed' }
  if (!pair.failed) return { ...base, where: 'only-good' }
  const key = pair.outputKeys[0]
  return { ...base, where: 'output', key, failedValue: outOf(pair.failed)[key], goodValue: outOf(pair.good)[key] }
}

export interface Seg {
  text: string
  changed: boolean
}

/** Common-prefix/common-suffix diff: `a` and `b` as segments, with only the differing middle marked changed. */
export function inlineDiff(a: string, b: string): { a: Seg[]; b: Seg[] } {
  let p = 0
  const max = Math.min(a.length, b.length)
  while (p < max && a[p] === b[p]) p++
  let s = 0
  while (s < max - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++
  const same = a.length === b.length && p === a.length
  // A pure insertion or deletion leaves an empty changed segment on the other side, so the UI can still mark the spot.
  const segs = (t: string): Seg[] =>
    [
      { text: t.slice(0, p), changed: false },
      { text: t.slice(p, t.length - s), changed: true },
      { text: t.slice(t.length - s), changed: false },
    ].filter((x) => x.text || (x.changed && !same))
  return { a: segs(a), b: segs(b) }
}

/** The window [from, to) of the text the segments spell, keeping the segment boundaries. */
export function clipSegs(segs: Seg[], from: number, to: number): Seg[] {
  let at = 0
  const out: Seg[] = []
  for (const g of segs) {
    const text = g.text.slice(Math.max(0, from - at), Math.max(0, to - at))
    if (text || (g.changed && at >= from && at <= to)) out.push({ text, changed: g.changed })
    at += g.text.length
  }
  return out
}
