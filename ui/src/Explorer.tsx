import { useCallback, useEffect, useState } from 'react'
import {
  errorText,
  getJson,
  isTrial,
  short,
  when,
  type RunLogs,
  type Team,
  type TeamRun,
} from './api'
import { ErrorBanner, Link } from './parts'

function Pane({
  title,
  onRefresh,
  loading,
  children,
}: {
  title: string
  onRefresh: () => void
  loading: boolean
  children: React.ReactNode
}) {
  return (
    <section className="pane">
      <header className="pane-header">
        <h2>{title}</h2>
        <button onClick={onRefresh} disabled={loading}>
          {loading ? 'Loading…' : 'Refresh'}
        </button>
      </header>
      {children}
    </section>
  )
}

const LANGGRAPH_HINT =
  'The LangGraph lab is not answering. Start it with make demo, then reload. LangSmith mode needs LANGSMITH_API_KEY.'

async function pull<T>(
  url: string,
  setLoading: (v: boolean) => void,
  setError: (v: string | null) => void,
  ok: (data: T) => void,
  empty: () => void,
) {
  setLoading(true)
  setError(null)
  try {
    ok(await getJson<T>(url))
  } catch (e) {
    setError(errorText(e))
    empty()
  } finally {
    setLoading(false)
  }
}

function Writes({ value }: { value: unknown }) {
  const [text, setText] = useState<string | null>(null)
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open && text === null) setText(JSON.stringify(value, null, 2))
      }}
    >
      <summary>writes</summary>
      {text !== null && <pre>{text}</pre>}
    </details>
  )
}

function Explorer() {
  const [teams, setTeams] = useState<Team[]>([])
  const [teamsLoading, setTeamsLoading] = useState(false)
  const [teamsError, setTeamsError] = useState<string | null>(null)
  const [selectedTeam, setSelectedTeam] = useState<Team | null>(null)

  const [runs, setRuns] = useState<TeamRun[]>([])
  const [runsLoading, setRunsLoading] = useState(false)
  const [runsError, setRunsError] = useState<string | null>(null)
  const [selectedThread, setSelectedThread] = useState<string | null>(null)

  const [logs, setLogs] = useState<RunLogs | null>(null)
  const [logsLoading, setLogsLoading] = useState(false)
  const [logsError, setLogsError] = useState<string | null>(null)
  const [runFilter, setRunFilter] = useState<string>('all')
  const [limit, setLimit] = useState<number>(50)

  const fetchRuns = useCallback(async (team: Team) => {
    await pull<TeamRun[]>(
      `/api/runs?assistant_id=${encodeURIComponent(team.assistant_id)}&limit=100`,
      setRunsLoading,
      setRunsError,
      setRuns,
      () => setRuns([]),
    )
  }, [])

  const fetchLogs = useCallback(async (threadId: string, logLimit: number) => {
    await pull<RunLogs>(
      `/api/logs?thread_id=${encodeURIComponent(threadId)}&limit=${logLimit}`,
      setLogsLoading,
      setLogsError,
      (data) => {
        setLogs(data)
        setRunFilter('all')
      },
      () => setLogs(null),
    )
  }, [])

  const selectTeam = useCallback(
    (team: Team) => {
      setSelectedTeam(team)
      setSelectedThread(null)
      setRuns([])
      setLogs(null)
      setLogsError(null)
      setRunFilter('all')
      void fetchRuns(team)
    },
    [fetchRuns],
  )

  const selectThread = useCallback(
    (threadId: string, logLimit: number) => {
      setSelectedThread(threadId)
      setLogs(null)
      void fetchLogs(threadId, logLimit)
    },
    [fetchLogs],
  )

  const loadTeams = useCallback(async () => {
    await pull<Team[]>(
      '/api/teams',
      setTeamsLoading,
      setTeamsError,
      (data) => {
        setTeams(data)
        const first = data[0] ?? null
        if (first) selectTeam(first)
        else {
          setSelectedTeam(null)
          setRuns([])
        }
      },
      () => setTeams([]),
    )
  }, [selectTeam])

  // Initial dashboard load on mount. This is the only effect that sets
  // state; all subsequent loads are driven by click/change handlers.
  useEffect(() => {
    void loadTeams()
  }, [loadTeams])

  const runIds = [
    ...new Set(
      (logs?.events ?? []).flatMap((e) => (e.run_id ? [e.run_id] : [])),
    ),
  ]
  const visibleEvents = (logs?.events ?? []).filter(
    (e) => runFilter === 'all' || e.run_id === runFilter,
  )
  const errorCount = visibleEvents.filter((e) => e.error).length

  return (
    <div className="dashboard">
      <header className="dashboard-header">
        <p>
          Browse every team, run and per-node log (errors first). This is the raw
          record from the server. It does not say which runs gave a wrong
          answer; &quot;idle&quot; only means the run finished without crashing.
          To find the broken agent, use <Link to="/">Diagnose a run</Link>.
        </p>
      </header>

      <div className="panes">
        <Pane
          title="Teams"
          onRefresh={loadTeams}
          loading={teamsLoading}
        >
          {teamsError && (
            <ErrorBanner message={teamsError} hint={LANGGRAPH_HINT} />
          )}
          {!teamsError && teams.length === 0 && !teamsLoading && (
            <div className="empty">No teams found.</div>
          )}
          <ul className="list">
            {teams.map((team) => (
              <li key={team.assistant_id}>
                <button
                  className={
                    selectedTeam?.assistant_id === team.assistant_id
                      ? 'selected'
                      : undefined
                  }
                  onClick={() => selectTeam(team)}
                >
                  <span className="row-title">
                    {team.name ?? team.graph_id}
                  </span>
                  <span className="row-sub">{team.graph_id}</span>
                </button>
              </li>
            ))}
          </ul>
        </Pane>

        <Pane
          title={selectedTeam ? `Runs · ${selectedTeam.graph_id}` : 'Runs'}
          onRefresh={() => {
            if (selectedTeam) {
              void fetchRuns(selectedTeam)
            }
          }}
          loading={runsLoading}
        >
          {runsError && (
            <ErrorBanner message={runsError} hint={LANGGRAPH_HINT} />
          )}
          {!runsError && !runsLoading && selectedTeam && runs.length === 0 && (
            <div className="empty">No runs for this team yet.</div>
          )}
          {!selectedTeam && (
            <div className="empty">Select a team first.</div>
          )}
          <ul className="list">
            {runs.map((run) => (
              <li key={run.thread_id}>
                <button
                  className={
                    selectedThread === run.thread_id ? 'selected' : undefined
                  }
                  onClick={() => selectThread(run.thread_id, limit)}
                >
                  <span className="row-title">
                    <code>{short(run.thread_id)}</code>
                    {isTrial(run) && (
                      <span
                        className="status"
                        title="A replay Sherlock ran while testing a group of nodes. Not one of your runs."
                      >
                        Sherlock trial
                      </span>
                    )}
                    {run.status && (
                      <span
                        className={`status status-${run.status}`}
                        title={
                          run.status === 'idle'
                            ? 'Finished without crashing. Says nothing about whether the answer was right.'
                            : undefined
                        }
                      >
                        {run.status}
                      </span>
                    )}
                  </span>
                  <span className="row-sub">{when(run.created_at)}</span>
                </button>
              </li>
            ))}
          </ul>
        </Pane>

        <Pane
          title={
            selectedThread
              ? `Logs · ${short(selectedThread)}`
              : 'Logs'
          }
          onRefresh={() => {
            if (selectedThread) {
              void fetchLogs(selectedThread, limit)
            }
          }}
          loading={logsLoading}
        >
          {logsError && (
            <ErrorBanner message={logsError} hint={LANGGRAPH_HINT} />
          )}
          {!logsError && !logsLoading && selectedThread && logs && (
            <>
              <div className="logs-toolbar">
                <label>
                  Run{' '}
                  <select
                    value={runFilter}
                    onChange={(e) => setRunFilter(e.target.value)}
                  >
                    <option value="all">all ({logs.events.length})</option>
                    {runIds.map((id) => (
                      <option key={id} value={id}>
                        {short(id)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Limit{' '}
                  <select
                    value={limit}
                    onChange={(e) => {
                      const next = Number(e.target.value)
                      setLimit(next)
                      if (selectedThread) {
                        void fetchLogs(selectedThread, next)
                      }
                    }}
                  >
                    {[10, 50, 100, 200].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
                {errorCount > 0 && (
                  <span className="error-count">
                    {errorCount} error{errorCount === 1 ? '' : 's'}
                  </span>
                )}
              </div>
              {visibleEvents.length === 0 && (
                <div className="empty">
                  No checkpoints{runFilter === 'all' ? '' : ' for this run'} yet.
                </div>
              )}
              <ol className="timeline">
                {visibleEvents.map((event, i) => (
                  <li
                    key={`${event.checkpoint_id ?? i}-${event.node}`}
                    className={event.error ? 'event event-error' : 'event'}
                  >
                    <div className="event-head">
                      <span className="event-step">
                        step {event.step ?? '–'}
                      </span>
                      <span className="event-node">{event.node}</span>
                      <code title={event.run_id ?? ''}>
                        {short(event.run_id)}
                      </code>
                    </div>
                    {event.error && (
                      <div className="event-error-msg">{event.error}</div>
                    )}
                    {event.writes != null && <Writes value={event.writes} />}
                  </li>
                ))}
              </ol>
            </>
          )}
          {!logsError && !logsLoading && !selectedThread && (
            <div className="empty">Select a run to inspect its logs.</div>
          )}
        </Pane>
      </div>
    </div>
  )
}

export default Explorer
