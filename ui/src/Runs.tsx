import { useState } from 'react'
import { upstream, useJson, when, type DiagnosisList, type Team } from './api'
import { Link } from './parts'
import { runPath } from './route'
import {
  STATUS_TEXT,
  byFailureThenNewest,
  causeOf,
  questionOf,
  statusOf,
  wentWrong,
  type RunStatus,
  type RunSummary,
} from './runs'

type Filter = 'failed' | 'passed' | 'all'

const TAG: Record<RunStatus, string> = { failed: 'tag-fail', crashed: 'tag-fail', passed: 'tag-pass', unchecked: 'tag-unk' }

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'failed', label: 'Failed' },
  { id: 'passed', label: 'Passed' },
  { id: 'all', label: 'All' },
]

/** "5 min ago", "3 h ago", "2 d ago". The exact time is the cell's title. */
function ago(iso: string | null): string {
  const t = iso ? Date.parse(iso) : NaN
  if (Number.isNaN(t)) return ''
  const s = Math.max(0, (Date.now() - t) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return `${Math.floor(s / 86400)} d ago`
}

function Empty() {
  return (
    <div className="runs-empty">
      <p><strong>No runs recorded yet.</strong></p>
      <p>
        Record one by starting your LangGraph server under the recorder: <code>sherlock-rec run langgraph dev</code>, then run your
        team once. To try Sherlock first, run <code>make demo</code>.
      </p>
    </div>
  )
}

export default function Runs() {
  const runs = useJson<RunSummary[]>('/api/runs/summary')
  const diags = useJson<DiagnosisList>('/api/diagnoses')
  const teams = useJson<Team[]>('/api/teams')
  const [chosen, setChosen] = useState<Filter | null>(null)
  const [team, setTeam] = useState('')

  if (runs.loading) return <p className="muted">Loading runs…</p>
  if (runs.error) return <p className="error-line" role="alert">{upstream(runs.error)}</p>

  const diagnosed = new Map((diags.data?.diagnoses ?? []).map((d) => [d.thread_id, d]))
  const teamName = (r: RunSummary) => teams.data?.find((t) => t.assistant_id === r.assistant_id)?.name ?? r.graph_id ?? ''
  const rows = (runs.data ?? [])
    .map((run) => ({ run, status: statusOf(run, diagnosed.has(run.thread_id)) }))
    .sort(byFailureThenNewest)
  if (rows.length === 0) return <Empty />

  const isFailure = (s: RunStatus) => s === 'failed' || s === 'crashed'
  const filter: Filter = chosen ?? (rows.some((r) => isFailure(r.status)) ? 'failed' : 'all')
  const teamIds = [...new Set(rows.map((r) => r.run.assistant_id).filter((id): id is string => !!id))]
  const shown = rows.filter(
    (r) =>
      (!team || r.run.assistant_id === team) &&
      (filter === 'all' || (filter === 'failed' ? isFailure(r.status) : r.status === 'passed')),
  )

  return (
    <div className="runs">
      <div className="runs-bar">
        <h1>Runs</h1>
        <label className="runs-team">
          Team
          <select value={team} onChange={(e) => setTeam(e.target.value)}>
            <option value="">All teams</option>
            {teamIds.map((id) => (
              <option key={id} value={id}>{teamName(rows.find((r) => r.run.assistant_id === id)!.run)}</option>
            ))}
          </select>
        </label>
        <div className="runs-filter" role="group" aria-label="Status">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setChosen(f.id)}>{f.label}</button>
          ))}
        </div>
        <span className="muted small" role="status">{shown.length} of {rows.length} runs</span>
      </div>
      {diags.error && <p className="error-line" role="alert">Saved diagnoses could not be read, so causes are missing: {diags.error}</p>}
      {shown.length === 0 ? (
        <p className="runs-empty">
          No {filter === 'all' ? '' : `${filter} `}runs{team ? ' for this team' : ''}.
          {filter !== 'all' && <> <button type="button" className="link" onClick={() => setChosen('all')}>Show all runs</button></>}
        </p>
      ) : (
        <table className="runs-table">
          <thead>
            <tr>
              <th scope="col">Status</th>
              <th scope="col">Question</th>
              <th scope="col">What went wrong</th>
              <th scope="col">Cause</th>
              <th scope="col">Team</th>
              <th scope="col">When</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(({ run, status }) => {
              const question = questionOf(run)
              const wrong = wentWrong(run, status)
              const cause = status === 'failed' && !diags.error ? causeOf(diagnosed.get(run.thread_id)) : ''
              return (
                <tr key={run.thread_id}>
                  <td><span className={`tag ${TAG[status]}`}>{STATUS_TEXT[status]}</span></td>
                  <td className="q" title={question}>
                    <span className="clamp"><Link to={runPath(run.thread_id)}>{question || <span className="mono">{run.thread_id}</span>}</Link></span>
                  </td>
                  <td className="w" title={wrong}><span className="clamp">{wrong}</span></td>
                  <td className="c"><span className="clamp">{cause}</span></td>
                  <td className="t"><span className="clamp">{teamName(run)}</span></td>
                  <td className="when" title={when(run.created_at)}>{ago(run.created_at)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </div>
  )
}
