import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errorText, useJson, type DiagnosisList, type RawRun, type RunRow, type Summary } from '../lib/api'
import type { Job } from '../lib/model'
import { humanize } from '../lib/format'

export type Group = 'broke' | 'unknown' | 'ref' | 'pass'

/** One test = the runs that share a test id (or, without one, the same input). `run` is its latest run. */
export interface TestRow {
  key: string
  name: string
  group: Group
  /** One line of status under the name. */
  line: string
  /** Nodes the diagnosis blames, when it found them. */
  cause: string[]
  run: RunRow
  diagnosis: Summary | null
  /** The newest passing run of the same test: the known-good run a diagnosis compares with. */
  good: RunRow | null
  runs: RunRow[]
}

export const iconFor = (g: Group) => (g === 'broke' ? 'fail' : g) as 'fail' | 'pass' | 'ref' | 'unknown'

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** The test's name: its `sherlock_test` id when the run has one, else the first text of its input. */
export function testName(row: RunRow, testId?: string): string {
  if (testId) return humanize(testId)
  const first = Object.values(row.input ?? {}).find((v) => typeof v === 'string') as string | undefined
  return clip(first ?? JSON.stringify(row.input ?? {}), 60)
}

export const causeText = (nodes: string[]) => (nodes.length ? `${humanize(nodes[0])}${nodes.length > 1 ? ` +${nodes.length - 1}` : ''} caused it` : '')

/** One line for the list: "A caused it", "A +1 caused it" (together), or "A or B caused it" (either one is enough). */
export const causeLine = (sets: string[][]) =>
  sets.length > 1 ? `${sets.map((s) => humanize(s[0]) + (s.length > 1 ? ` +${s.length - 1}` : '')).join(' or ')} caused it` : causeText(sets[0] ?? [])

/** "2m", "3h", "4d": short enough for the list row. */
export function shortAgo(iso: string | null | undefined): string {
  const t = iso ? Date.parse(iso) : NaN
  if (Number.isNaN(t)) return ''
  const s = Math.max(0, (Date.now() - t) / 1000)
  return s < 60 ? 'now' : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`
}

export function buildTests(rows: RunRow[], diagnoses: Summary[], testIds: Record<string, string>): TestRow[] {
  const byThread = new Map(diagnoses.map((d) => [d.thread_id, d]))
  const sorted = [...rows].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
  const groups = new Map<string, RunRow[]>()
  for (const r of sorted) {
    const key = testIds[r.thread_id] ?? JSON.stringify(r.input)
    groups.set(key, [...(groups.get(key) ?? []), r])
  }
  const tests: TestRow[] = []
  for (const [key, runs] of groups) {
    const run = runs[0]
    const good = runs.find((r) => r.outcome === 'pass') ?? null
    const diagnosis = byThread.get(run.thread_id) ?? null
    const cause = diagnosis?.status === 'found' ? [...new Set(diagnosis.minimal_sets.flat())] : []
    let group: Group
    let line: string
    if (run.outcome === 'pass') [group, line] = ['pass', 'Passing']
    else if (run.outcome === null && !diagnosis) [group, line] = ['ref', 'No check has run on it yet']
    else if (diagnosis?.status === 'abstain') [group, line] = ['unknown', "Can't tell which agent caused it"]
    else if (diagnosis) [group, line] = ['broke', causeLine(diagnosis.minimal_sets) || 'Diagnosed']
    else if (good) [group, line] = ['broke', 'Wrong answer, cause not found yet']
    else [group, line] = ['ref', 'It has never passed, so there is nothing to compare with']
    tests.push({ key, name: testName(run, testIds[run.thread_id]), group, line, cause, run, diagnosis, good, runs })
  }
  const order: Group[] = ['broke', 'unknown', 'ref', 'pass']
  return tests.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group))
}

/** Everything the pipeline and the run screen need to list tests: runs, diagnoses and test ids. */
export function useTests(assistantId: string | undefined) {
  const q = assistantId ? `assistant_id=${encodeURIComponent(assistantId)}&` : ''
  const summary = useJson<RunRow[]>(`/api/runs/summary?${q}limit=500`)
  const raw = useJson<RawRun[]>(`/api/runs?${q}limit=500`)
  const diag = useJson<DiagnosisList>('/api/diagnoses')
  const ids: Record<string, string> = {}
  for (const r of raw.data ?? []) if (typeof r.metadata?.sherlock_test === 'string') ids[r.thread_id] = r.metadata.sherlock_test
  // A run made outside `sherlock test` (pytest) has no id: it is the same test as a run with the same input that has one.
  const idByInput = new Map<string, string>()
  for (const r of summary.data ?? []) if (ids[r.thread_id]) idByInput.set(JSON.stringify(r.input), ids[r.thread_id])
  for (const r of summary.data ?? []) {
    const id = ids[r.thread_id] ?? idByInput.get(JSON.stringify(r.input))
    if (id) ids[r.thread_id] = id
  }
  const reload = () => {
    summary.reload()
    raw.reload()
    diag.reload()
  }
  return {
    rows: summary.data,
    diagnoses: diag.data?.diagnoses ?? null,
    tests: summary.data && diag.data ? buildTests(summary.data, diag.data.diagnoses, ids) : null,
    error: summary.error ?? diag.error,
    loading: summary.loading || diag.loading,
    reload,
  }
}

interface Item {
  team: string
  failed: string
  good: string
}

/** Runs diagnoses one after another (the server runs one job at a time) and polls each job. */
export function useFindCauses(onJobDone: () => void) {
  const [state, setState] = useState<{ total: number; done: number; job: Job | null; error: string | null } | null>(null)
  const alive = useRef(true)
  const done = useRef(onJobDone)
  useEffect(() => {
    alive.current = true
    done.current = onJobDone
    return () => {
      alive.current = false
    }
  }, [onJobDone])
  const start = useCallback(async (items: Item[]) => {
    setState({ total: items.length, done: 0, job: null, error: null })
    let error: string | null = null
    for (const [i, it] of items.entries()) {
      try {
        const id = await api.diagnose(it.team, it.failed, it.good)
        for (;;) {
          const job = await api.job(id)
          if (!alive.current) return
          setState({ total: items.length, done: i, job, error })
          if (job.state !== 'running') {
            if (job.state === 'failed') error = job.error ?? 'The diagnosis failed.'
            break
          }
          await new Promise((r) => setTimeout(r, 1000))
        }
      } catch (e) {
        error = errorText(e)
      }
      if (!alive.current) return
      done.current()
    }
    setState((s) => (s ? { ...s, done: items.length, job: null, error } : s))
  }, [])
  const busy = !!state && state.done < state.total
  return { state, busy, start, clear: () => setState(null) }
}

/** The sentence under "Finding the cause…", from the job's progress events. */
export function jobProgress(job: Job | null): string {
  if (!job) return 'Starting…'
  const plan = [...job.events].reverse().find((e) => e.event === 'plan')
  const trials = job.events.filter((e) => e.event === 'trial').length
  const max = plan && plan.event === 'plan' ? plan.max_trials : undefined
  return trials ? `${trials} experiment${trials === 1 ? '' : 's'} done${max ? ` of up to ${max}` : ''}` : 'Reading the recording…'
}
