import { useEffect, useRef, useState } from 'react'
import { errorText, upstream, useJson, when, type Diagnosis, type DiagnosisList, type Info, type Team } from './api'
import Diagnosed from './Diagnosed'
import { startDiagnosis, useJob } from './jobs'
import type { Job, StepsView } from './model'
import { Link } from './parts'
import { runPath } from './route'
import RunHeader, { ExportMenu } from './RunHeader'
import { ago, statusOf, suggestedGood, type RunSummary } from './runs'
import Wrong from './Wrong'

/** A failed or marked-wrong run with no diagnosis yet: one button, then progress, then the result. */
function FindCause({ run, all, onDone }: { run: RunSummary; all: RunSummary[]; onDone: () => void }) {
  const info = useJson<Info>('/api/info')
  const jobs = useJson<Job[]>('/api/jobs')
  const [jobId, setJobId] = useState<number | null>(null)
  const [startError, setStartError] = useState<string | null>(null)
  const running = jobs.data?.find((j) => j.failed === run.thread_id && j.state === 'running')?.id ?? null
  const { job, error } = useJob(jobId ?? running)
  const good = suggestedGood(run, all)

  const done = job?.state === 'done'
  useEffect(() => {
    if (done) onDone()
  }, [done, onDone])

  const start = () => {
    if (!info.data || !good || !run.assistant_id) return
    setStartError(null)
    startDiagnosis(info.data, run.assistant_id, run.thread_id, good.thread_id)
      .then(setJobId)
      .catch((e) => setStartError(errorText(e)))
  }
  const replays = job?.events.filter((e) => e.event === 'trial').length ?? 0
  const off = info.data && !info.data.run?.enabled
  // A plain "wrong" mark names no answer to compare against: the team's check passed, so the search would end at "already passes".
  const needsExpected = run.marked_wrong === 'wrong'
  return (
    <div className="cause find">
      {job?.state === 'running' ? (
        <p role="status">Finding the cause… {replays} {replays === 1 ? 'replay' : 'replays'} done.</p>
      ) : (
        <>
          <div className="find-action">
            <button type="button" className="btn-primary" disabled={!good || !info.data?.run?.enabled || needsExpected} onClick={start}>Find the cause</button>
            {good && <span className="muted small">Compared with the <Link to={runPath(good.thread_id)}>passing run</Link> from <span title={when(good.created_at)}>{ago(good.created_at)}</span>.</span>}
          </div>
          {needsExpected && <p className="muted">Sherlock needs to know what the answer should have said. Choose &quot;This answer is wrong&quot; again and type the expected answer.</p>}
          {!good && <p className="muted">No passing run of this team to compare with. Record one that passes, then reload.</p>}
          {off && <p className="muted">The button is off: start <code>sherlock serve</code> with <code>--project DIR</code>.</p>}
        </>
      )}
      {job?.state === 'failed' && <p className="error-line" role="alert">{job.error ?? 'The search stopped without an answer.'}</p>}
      {(startError || error) && <p className="error-line" role="alert">{startError ?? error}</p>}
    </div>
  )
}

const DOWN = 'The live server is not answering, so the steps and the comparison are hidden.'

export default function RunPage({ id }: { id: string }) {
  const diags = useJson<DiagnosisList>('/api/diagnoses')
  const runs = useJson<RunSummary[]>('/api/runs/summary')
  const teams = useJson<Team[]>('/api/teams')
  const enc = encodeURIComponent(id)
  const diagnosed = diags.data?.diagnoses.some((d) => d.thread_id === id) ?? false
  const listed = runs.data?.find((r) => r.thread_id === id)
  // A run older than the list's window is not in it: ask for that one run.
  const older = useJson<RunSummary[]>(runs.data && !listed ? `/api/runs/summary?thread_id=${enc}` : null)
  const run = listed ?? older.data?.[0]
  const status = run ? statusOf(run, diagnosed) : diagnosed ? 'failed' : null
  const diag = useJson<Diagnosis>(diagnosed ? `/api/diagnoses/${enc}` : null)
  const goodId = diag.data?.artifact.known_good_source?.thread_id
  // A saved diagnosis is a local file: only the steps and the comparison need the live server.
  const down = runs.error !== null
  const needSteps = (status === 'failed' || status === 'marked' || status === 'crashed') && !down
  const fRun = useJson<StepsView>(needSteps ? `/api/runs/${enc}/steps` : null)
  const gRun = useJson<StepsView>(goodId && !down ? `/api/runs/${encodeURIComponent(goodId)}/steps` : null)
  const report = useRef<HTMLDivElement>(null)
  const reloadDiagnoses = diags.reload
  const marked = () => {
    runs.reload()
    older.reload()
  }

  const loading = diags.loading || runs.loading || older.loading || (diagnosed && diag.loading)
  const error = diags.error ?? diag.error ?? (diagnosed ? null : (runs.error ?? older.error))
  let body
  if (loading) body = <p className="muted">Loading the run…</p>
  else if (error) body = <p className="error-line" role="alert">{upstream(error)}</p>
  else if (!status) body = <p className="muted">This server has no run with that id.</p>
  else {
    const d = diag.data
    const teamId = run?.assistant_id
    const team = teams.data?.find((t) => t.assistant_id === teamId)?.name ?? run?.graph_id ?? d?.summary.graph_id ?? 'Run'
    const failedChecks = d?.artifact.check?.results.filter((r) => !r.pass).map((r) => r.reason) ?? run?.failed ?? []
    const stepsError = down ? DOWN : upstream(fRun.error)
    body = (
      <>
        <RunHeader
          team={team}
          run={run}
          status={status}
          reasons={failedChecks}
          steps={fRun.data}
          stepsError={stepsError}
          actions={d ? <ExportMenu d={d} report={report} /> : status === 'passed' || status === 'marked' ? <span data-noshare><Wrong failed={id} onMarked={marked} /></span> : null}
        >
          {status === 'passed' && <p>This run passed its check.</p>}
          {status === 'marked' && <p>You marked this run&apos;s answer as wrong.</p>}
          {status === 'crashed' && !d && <p>This run crashed before it gave an answer, so there is nothing to check.</p>}
          {status === 'unchecked' && <p>Sherlock has not checked this run: no check is set up for its team.</p>}
          {down && d && <p className="muted" role="status">{DOWN} The saved diagnosis below still works.</p>}
        </RunHeader>
        {d ? (
          <Diagnosed d={d} fRun={fRun.data} gRun={gRun.data} fError={stepsError} gError={down ? DOWN : upstream(gRun.error)} goodRun={runs.data?.find((r) => r.thread_id === goodId)} />
        ) : (
          (status === 'failed' || status === 'marked') && run && <FindCause run={run} all={runs.data ?? []} onDone={reloadDiagnoses} />
        )}
      </>
    )
  }
  return (
    <div className="runpage" ref={report}>
      <Link to="/" className="runpage-back">← All runs</Link>
      {body}
    </div>
  )
}
