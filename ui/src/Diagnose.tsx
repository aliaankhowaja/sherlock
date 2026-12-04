import { useState } from 'react'
import { errorText, short, upstream, useJson, type Info } from './api'
import { clock, type GraphView, type Job, type JobEvent } from './model'
import { startDiagnosis } from './jobs'
import { Glyph } from './Kv'
import { jobFrames } from './script'
import PipelineStage from './Stage'
import { buildCommand, setText } from './terms'

type Item = { label: string; state: 'done' | 'now' | 'bad'; at?: number }

/** The step checklist beside the live stage, straight from the job's progress events. */
function ofKind<E extends JobEvent['event']>(job: Job, name: E) {
  return job.events.filter((e): e is Extract<JobEvent, { event: E }> => e.event === name)
}

function checklist(job: Job): Item[] {
  const items: Item[] = []
  const at = (e?: JobEvent) => e?.at_ms
  const s = (v: unknown) => String(v ?? '')
  const check = ofKind(job, 'check')[0]
  if (check) items.push({ label: check.pass ? 'Already passes' : 'Failed its check', state: check.pass ? 'bad' : 'done', at: at(check) })
  const sources = ofKind(job, 'sources')[0]
  if (sources) items.push({ label: 'Compared with known-good', state: 'done', at: at(sources) })
  const plan = ofKind(job, 'plan')[0]
  if (plan) items.push({ label: `Planned ${(plan.candidates ?? []).length} to test, ${Object.keys(plan.pruned ?? {}).length} pruned`, state: 'done', at: at(plan) })
  const trials = ofKind(job, 'trial')
  const forks = ofKind(job, 'fork')
  for (const t of ofKind(job, 'trial_start')) {
    const r = (t.restored ?? []).join(' + ')
    const end = trials.find((e) => e.n === t.n)
    const fork = forks.find((e) => e.at_ms >= t.at_ms && (!end || e.at_ms <= end.at_ms))
    if (fork) items.push({ label: `Fork before ${s(fork.fork_node)}`, state: 'done', at: at(fork) })
    items.push(end
      ? { label: `Trial ${s(t.n)}: ${r} → ${s(end.verdict)}`, state: end.verdict === 'pass' ? 'done' : 'bad', at: at(end) }
      : { label: `Trial ${s(t.n)}: ${r}`, state: job.state === 'running' ? 'now' : 'bad', at: at(t) })
  }
  const done = ofKind(job, 'done')[0]
  if (done) items.push({ label: done.status === 'found' ? `Verdict: ${setText(done.minimal_sets ?? [])}` : 'Verdict: cannot say', state: 'done', at: at(done) })
  if (job.state === 'running' && !done && !items.some((i) => i.state === 'now')) items.push({ label: 'Working…', state: 'now' })
  if (job.state === 'failed') items.push({ label: job.error ?? 'The diagnosis stopped without a verdict', state: 'bad' })
  return items
}

const GLYPH = { done: 'check', now: 'dot', bad: 'cross' } as const

function jobSpan(job: Job): string {
  if (job.started_ms == null) return ''
  const end = job.finished_ms ?? job.started_ms + (job.events.at(-1)?.at_ms ?? 0)
  const seconds = Math.max(0, (end - job.started_ms) / 1000)
  return ` · ${seconds.toFixed(1)}s`
}

interface Props {
  info: Info | null
  infoError: string | null
  team: string
  failed: string
  good: string
  job: Job | null
  jobError: string | null
  diagnosed: boolean
  onJob: (id: number) => void
  onPick: () => void
  onVerdict: () => void
}

export default function Diagnose(p: Props) {
  const graph = useJson<GraphView>(p.team ? `/api/teams/${encodeURIComponent(p.team)}/graph` : null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = p.info?.run
  const command = buildCommand(p.info, p.failed, p.good)
  const otherJob = run?.running_job != null && run.running_job !== p.job?.id

  const start = () => {
    if (!p.info) return
    setBusy(true)
    setError(null)
    startDiagnosis(p.info, p.team, p.failed, p.good)
      .then(p.onJob)
      .catch((e) => setError(errorText(e)))
      .finally(() => setBusy(false))
  }

  if (p.infoError) return <p className="error-line">Server down ({p.infoError}).</p>
  if (!p.good) {
    return (
      <div className="screen blank">
        <p className="lede">No known-good run picked.</p>
        <button type="button" className="btn-primary" onClick={p.onPick}>Pick a known-good run</button>
      </div>
    )
  }

  const launch = (
    <div className="launch">
      <div>
        <p className="lede"><code>{short(p.failed)}</code> · known-good <code>{short(p.good)}</code></p>
        {p.diagnosed && !p.job && <p className="muted small">A verdict is already on disk. Running again replaces it.</p>}
        {otherJob && <p className="error-line">Another diagnosis (job {run?.running_job}) is running. Wait for it to finish.</p>}
        {error && <p className="error-line">{error}</p>}
        {run && !run.enabled && <p className="muted small">Run button is off. Use the command below.</p>}
      </div>
      {run?.enabled && (
        <button type="button" className="btn-primary btn-big" disabled={busy || otherJob || p.job?.state === 'running'} onClick={start}>
          {busy ? 'Starting…' : p.job ? 'Run diagnosis again' : 'Run diagnosis'}
        </button>
      )}
      <details className="cmd" open={run ? !run.enabled : false}>
        <summary>The same diagnosis as a terminal command</summary>
        <code>{command}</code>
      </details>
    </div>
  )

  return (
    <div className="screen">
      {launch}
      {p.jobError && <p className="error-line">{p.jobError}</p>}
      {p.job && graph.error && <p className="error-line">{upstream(graph.error)}</p>}
      {p.job && !graph.data && !graph.error && <p className="muted">Drawing the pipeline…</p>}
      {p.job && graph.data && (
        <div className="diag">
          <PipelineStage key={p.job.id} graph={graph.data} frames={jobFrames(p.job.events)} live={p.job.state === 'running'} autoplay />
          <aside className="checklist" aria-label="Diagnosis steps">
            <h3 className="eyebrow">Job {p.job.id} · {p.job.state}{jobSpan(p.job)}</h3>
            <ol>
              {checklist(p.job).map((i, n) => (
                <li key={n} className={`ck-${i.state}`}>
                  <span className="ck-g"><Glyph name={GLYPH[i.state]} /></span>
                  <span>{i.label}</span>
                  {i.at !== undefined && <span className="ck-t">{clock(i.at)}</span>}
                </li>
              ))}
            </ol>
            {p.job.state === 'done' && <button type="button" className="btn-primary" onClick={p.onVerdict}>Read the verdict</button>}
          </aside>
        </div>
      )}
    </div>
  )
}
