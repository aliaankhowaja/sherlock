import { useRef, useState } from 'react'
import { upstream, useJson, when, type Diagnosis } from './api'
import { nodeName, value, type GNode, type GraphView, type RunStep, type StepsView } from './model'
import NodeCard from './NodeCard'
import { KIND_LABEL } from './terms'
import './steps.css'

type Filter = 'all' | 'differs' | 'errors'

interface Row {
  s: RunStep
  /** "agg_month", or "agg_month (2nd run)" when the agent ran more than once. */
  label: string
  /** The passing run's step for the same agent and the same occurrence. */
  good?: RunStep
  differs: boolean
  /** Waterfall position and width, in percent of the run. */
  bar?: { left: number; width: number }
}

const ordinal = (n: number) => `${n}${['th', 'st', 'nd', 'rd'][(n % 100 > 10 && n % 100 < 14) || n % 10 > 3 ? 0 : n % 10]}`

function duration(ms: number | null): string {
  if (ms === null) return '–'
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(2)} s`
}

const at = (iso?: string | null) => (iso ? Date.parse(iso) : NaN)

/** Number repeated agents, pair each step with the passing run's same occurrence, and place it on the run's timeline. */
function rowsOf(f: StepsView, g: StepsView | null): Row[] {
  const total: Record<string, number> = {}
  for (const s of f.steps) total[s.node] = (total[s.node] ?? 0) + 1
  const goodRuns: Record<string, RunStep[]> = {}
  for (const s of g?.steps ?? []) (goodRuns[s.node] ??= []).push(s)
  const t0 = Math.min(...f.steps.map((s) => at(s.started_at)).filter((t) => !isNaN(t)))
  const span = Math.max(...f.steps.map((s) => at(s.finished_at)).filter((t) => !isNaN(t))) - t0
  const seen: Record<string, number> = {}
  return f.steps.map((s) => {
    const k = (seen[s.node] = (seen[s.node] ?? -1) + 1)
    const good = goodRuns[s.node]?.[k]
    const a = at(s.started_at)
    const b = at(s.finished_at)
    return {
      s,
      label: nodeName(s.node) + (total[s.node] > 1 ? ` (${ordinal(k + 1)} run)` : ''),
      good,
      differs: !!g && s.node !== '__start__' && !s.error && (!good || JSON.stringify(good.output) !== JSON.stringify(s.output)),
      bar: span > 0 && !isNaN(a) && !isNaN(b) ? { left: ((a - t0) / span) * 100, width: Math.max(((b - a) / span) * 100, 0.6) } : undefined,
    }
  })
}

function readStep(): number | null {
  const v = new URLSearchParams(window.location.search).get('step')
  return v === null || v === '' || isNaN(+v) ? null : +v
}

/** `?step=7` keeps the open step in the link, next to `?tab=steps`. */
function writeStep(i: number | null) {
  const url = new URL(window.location.href)
  if (i === null) url.searchParams.delete('step')
  else url.searchParams.set('step', String(i))
  window.history.replaceState(null, '', url)
}

interface LogEvent {
  step: number | null
  node: string
  writes: unknown
  error: string | null
  created_at: string | null
}

/** The recorded events as stored. Fetched only once opened. */
function RawEvents({ threadId }: { threadId: string }) {
  const [open, setOpen] = useState(false)
  const logs = useJson<{ events: LogEvent[] }>(open ? `/api/logs?thread_id=${encodeURIComponent(threadId)}` : null)
  return (
    <details className="raw" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Raw events</summary>
      {open && logs.loading && <p className="muted small">Loading the events…</p>}
      {open && logs.error && <p className="error-line" role="alert">{upstream(logs.error)}</p>}
      {logs.data && (
        <div className="raw-scroll" tabIndex={0} role="region" aria-label="Raw events">
          <table className="raw-table">
            <thead>
              <tr><th scope="col">Step</th><th scope="col">Agent</th><th scope="col">Wrote</th><th scope="col">Error</th><th scope="col">Recorded</th></tr>
            </thead>
            <tbody>
              {logs.data.events.map((e, i) => (
                <tr key={i}>
                  <td>{e.step ?? '–'}</td>
                  <td>{e.node}</td>
                  <td title={JSON.stringify(e.writes)}>{value(e.writes, 140, false)}</td>
                  <td className={e.error ? 'bad' : undefined}>{e.error ? value(e.error, 100) : ''}</td>
                  <td>{when(e.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </details>
  )
}

/** Every step of the run in order, with timing. A step opens in a detail panel; raw events sit at the bottom. */
export default function Steps({ d, fRun, gRun, fError, gError }: { d: Diagnosis; fRun: StepsView | null; gRun: StepsView | null; fError: string | null; gError: string | null }) {
  const graph = useJson<GraphView>(`/api/diagnoses/${encodeURIComponent(d.summary.thread_id)}/graph`)
  const [filter, setFilter] = useState<Filter>('all')
  const [sel, setSel] = useState<number | null>(readStep)
  const panel = useRef<HTMLElement>(null)
  if (!fRun) return fError ? <p className="error-line" role="alert">{fError}</p> : <p className="muted">Loading the steps…</p>

  const rows = rowsOf(fRun, gRun)
  const blamed = new Set(d.summary.minimal_sets.flat())
  const counts: Record<Filter, number> = { all: rows.length, differs: rows.filter((r) => r.differs).length, errors: rows.filter((r) => r.s.error).length }
  const shown = rows.filter((r) => filter === 'all' || (filter === 'differs' ? r.differs : !!r.s.error))
  const hasBar = rows.some((r) => r.bar)
  const row = rows.find((r) => r.s.index === sel)

  const pick = (i: number | null) => {
    setSel(i)
    writeStep(i)
    if (i !== null) setTimeout(() => panel.current?.scrollIntoView({ block: 'nearest' }))
  }
  const chips: [Filter, string][] = [['all', 'All'], ['differs', 'Differs from passing run'], ['errors', 'Errors']]
  const node = (r: Row): GNode =>
    graph.data?.nodes.find((n) => n.id === r.s.node) ?? { id: nodeName(r.s.node), role: 'node', kind: r.s.kind, status: null, reason: '', layer: 0, row: 0, verdict: null, faults: [] }

  return (
    <div className="steps">
      <div className="steps-bar">
        <div className="chips" role="group" aria-label="Filter steps">
          {chips.map(([id, text]) => (
            <button key={id} type="button" className="chip" aria-pressed={filter === id} onClick={() => setFilter(id)}>
              {text} <span className="chip-n">{counts[id]}</span>
            </button>
          ))}
        </div>
        {!gRun && <span className="muted small">{d.artifact.known_good_source?.thread_id ? (gError ?? 'Loading the passing run…') : 'No passing run to compare with.'}</span>}
      </div>
      <div className={`steps-layout${row ? ' has-panel' : ''}`}>
        <div className="steps-scroll">
          <table className="steps-table">
            <thead>
              <tr>
                <th scope="col" className="c-n">#</th>
                <th scope="col">Agent</th>
                <th scope="col" className="c-kind">Kind</th>
                <th scope="col" className="c-time">Time</th>
                {hasBar && <th scope="col" className="c-bar">Timeline</th>}
                <th scope="col" className="c-status">Status</th>
                <th scope="col" className="c-wrote">Wrote</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const { s } = r
                return (
                  <tr
                    key={s.index}
                    tabIndex={0}
                    className={`${r.s.index === sel ? 'is-sel ' : ''}${s.error ? 'is-err' : r.differs ? 'is-diff' : ''}`}
                    aria-current={s.index === sel ? 'true' : undefined}
                    onClick={() => pick(s.index === sel ? null : s.index)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        pick(s.index === sel ? null : s.index)
                      }
                    }}
                  >
                    <td className="c-n mono">{s.index}</td>
                    <th scope="row" className="c-agent">
                      <span className="mono">{r.label}</span>
                      {blamed.has(s.node) && <span className="tag tag-fail">cause</span>}
                    </th>
                    <td className="c-kind">{s.kind ? KIND_LABEL[s.kind] : '–'}</td>
                    <td className="c-time mono">{duration(s.duration_ms)}</td>
                    {hasBar && (
                      <td className="c-bar" aria-hidden="true">
                        {r.bar && <div className="wf"><i style={{ left: `${r.bar.left}%`, width: `${r.bar.width}%` }} /></div>}
                      </td>
                    )}
                    <td className={`c-status${s.error ? ' st-err' : r.differs ? ' st-diff' : ''}`}>{s.error ? 'Error' : r.differs ? 'Differs from passing run' : 'OK'}</td>
                    <td className="c-wrote mono" title={s.changed.join(', ')}>{s.changed.join(', ') || '–'}</td>
                  </tr>
                )
              })}
              {!shown.length && (
                <tr><td colSpan={hasBar ? 7 : 6} className="muted">No steps match this filter.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {row ? (
          <section className="steps-panel" aria-label={`Step ${row.s.index}`} ref={panel}>
            <div className="steps-panel-head">
              <span>Step {row.s.index}: <b className="mono">{row.label}</b></span>
              <button type="button" className="inspect-close" onClick={() => pick(null)}>Close</button>
            </div>
            <NodeCard node={node(row)} step={row.s} good={row.good} checkFailed={d.artifact.check?.pass === false} />
          </section>
        ) : (
          <p className="muted small steps-hint">Select a step to see what it received and produced.</p>
        )}
      </div>
      <RawEvents threadId={fRun.thread_id} />
    </div>
  )
}
