import { useState } from 'react'
import { errorText, upstream, useJson, when, type DiagnosisList, type Info } from './api'
import { startDiagnosis, useJob } from './jobs'
import type { Job } from './model'
import { Link } from './parts'
import { questionOf, statusOf, suggestedGood, wentWrong, type RunSummary } from './runs'
import Verdict from './Verdict'

/** A failed run with no diagnosis yet: one button, then progress, then the result. */
function FindCause({ run, all }: { run: RunSummary; all: RunSummary[] }) {
  const info = useJson<Info>('/api/info')
  const jobs = useJson<Job[]>('/api/jobs')
  const [jobId, setJobId] = useState<number | null>(null)
  const [startError, setStartError] = useState<string | null>(null)
  const running = jobs.data?.find((j) => j.failed === run.thread_id && j.state === 'running')?.id ?? null
  const { job, error } = useJob(jobId ?? running)
  const good = suggestedGood(run, all)

  if (job?.state === 'done') return <Verdict failed={run.thread_id} />

  const start = () => {
    if (!info.data || !good || !run.assistant_id) return
    setStartError(null)
    startDiagnosis(info.data, run.assistant_id, run.thread_id, good.thread_id)
      .then(setJobId)
      .catch((e) => setStartError(errorText(e)))
  }
  const replays = job?.events.filter((e) => e.event === 'trial').length ?? 0
  const off = info.data && !info.data.run?.enabled
  return (
    <div className="runpage-cause">
      {job?.state === 'running' ? (
        <p role="status">Finding the cause… {replays} {replays === 1 ? 'replay' : 'replays'} done.</p>
      ) : (
        <>
          <div className="runpage-action">
            <button type="button" className="btn-primary" disabled={!good || !info.data?.run?.enabled} onClick={start}>Find the cause</button>
            {good && <span className="muted small">Compared with the passing run from {when(good.created_at)}.</span>}
          </div>
          {!good && <p className="muted">No passing run of this team to compare with. Record one that passes, then reload.</p>}
          {off && <p className="muted">The button is off: start <code>sherlock serve</code> with <code>--project DIR</code>.</p>}
        </>
      )}
      {job?.state === 'failed' && <p className="error-line" role="alert">{job.error ?? 'The search stopped without an answer.'}</p>}
      {(startError || error) && <p className="error-line" role="alert">{startError ?? error}</p>}
    </div>
  )
}

export default function RunPage({ id }: { id: string }) {
  const diags = useJson<DiagnosisList>('/api/diagnoses')
  const runs = useJson<RunSummary[]>('/api/runs/summary')
  const diagnosed = diags.data?.diagnoses.some((d) => d.thread_id === id) ?? false
  const run = runs.data?.find((r) => r.thread_id === id)
  const status = run ? statusOf(run, diagnosed) : null

  let body
  if (diags.loading || (!diagnosed && runs.loading)) body = <p className="muted">Loading the run…</p>
  else if (diagnosed) body = <Verdict failed={id} />
  else if (runs.error || diags.error) body = <p className="error-line" role="alert">{upstream(runs.error ?? diags.error)}</p>
  else if (!run || !status) body = <p className="muted">This server has no run with that id.</p>
  else {
    body = (
      <div className="runpage-head">
        <p className="runpage-question" title={questionOf(run)}>{questionOf(run)}</p>
        {status === 'passed' && <p>This run passed its check.</p>}
        {status === 'crashed' && <p>This run crashed before it gave an answer, so there is nothing to check.</p>}
        {status === 'unchecked' && <p>Sherlock has not checked this run: no check is set up for its team.</p>}
        {status === 'failed' && (
          <>
            <p>{wentWrong(run, status)}</p>
            <FindCause run={run} all={runs.data ?? []} />
          </>
        )}
      </div>
    )
  }
  return (
    <div className="runpage">
      <Link to="/" className="runpage-back">← All runs</Link>
      {body}
    </div>
  )
}
