import { useEffect, useState, useSyncExternalStore } from 'react'
import { api, errorText, useJson, type AgentsStats, type CallsView, type SessionRow, type Team } from '../lib/api'
import type { GraphView } from '../lib/model'
import { useTeam } from '../lib/team'
import { canvasKind, kindsFromCalls } from '../lib/kinds'
import { runPath } from '../lib/route'
import { fmtMs } from '../lib/format'
import { Canvas } from '../graph/Canvas'
import { Crumbs, Page } from '../shell/Shell'
import { Icon, StatusIcon } from '../shell/Icon'
import { Workspace } from '../shell/Workspace'
import AgentDetails from '../run/details/AgentDetails'
import { AgentPanel } from './AgentPanel'
import { RunTests } from './RunTests'
import { goTo } from './nav'
import { explain } from './explain'
import { Problem } from './Problem'
import { SessionStrip } from './Strip'
import { TestsPanel } from './TestsPanel'
import { iconFor, useFindCauses, useTests, type TestRow } from './tests'
import './pipeline.css'

/** The app is down: start it with the server's own app button, wait for it, then reload. */
function StartApp() {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const go = async () => {
    setBusy(true)
    setErr(null)
    try {
      await api.appStart()
      for (let i = 0; i < 80; i++) {
        await new Promise((r) => setTimeout(r, 1500))
        if ((await api.app()).state === 'running') return window.location.reload()
      }
      setErr('The app did not answer within two minutes. Its log is .sherlock/app.log.')
    } catch (e) {
      setErr(errorText(e))
    }
    setBusy(false)
  }
  return (
    <>
      <button className="btn sm primary" disabled={busy} onClick={go}>{busy ? 'Starting your app...' : 'Start my app'}</button>{' '}
      {err ? <p role="alert">{err}</p> : null}
    </>
  )
}

/** `/` (the pipeline home) and `/tests` (every test as a table). */
export function PipelineScreen({ tests = false }: { tests?: boolean }) {
  const { team, error } = useTeam()
  const crumb = <Crumbs items={[{ label: tests ? 'Tests' : 'Pipeline' }]} />
  let body
  if (team) body = tests ? <TestsTable team={team} /> : <Home team={team} />
  else if (error) body = <Problem {...explain(error, "Couldn't load your team")} onRetry={() => window.location.reload()}><StartApp /></Problem>
  else body = <div className="empty-teach">Loading…</div>
  return <Page crumb={crumb}>{body}</Page>
}

const NARROW = '(max-width: 1499px)'
const onNarrow = (cb: () => void) => {
  const m = window.matchMedia(NARROW)
  m.addEventListener('change', cb)
  return () => m.removeEventListener('change', cb)
}

function Home({ team }: { team: Team }) {
  const id = encodeURIComponent(team.assistant_id)
  const graph = useJson<GraphView>(`/api/teams/${id}/graph`)
  const stats = useJson<AgentsStats>(`/api/agents/stats?assistant_id=${id}`)
  const sessions = useJson<SessionRow[]>(`/api/sessions?assistant_id=${id}`)
  const t = useTests(team.assistant_id)
  const newest = t.rows?.length ? t.rows.reduce((a, r) => (r.created_at > a.created_at ? r : a)).thread_id : null
  const calls = useJson<CallsView>(newest ? `/api/runs/${encodeURIComponent(newest)}/calls` : null)
  const kinds = calls.data ? kindsFromCalls(calls.data) : {}
  const [sel, setSel] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [hiddenByUser, setHidden] = useState(false)
  // On a narrow window the tests panel makes room for the inspector.
  const narrow = useSyncExternalStore(onNarrow, () => window.matchMedia(NARROW).matches)
  const hidden = hiddenByUser || (narrow && !!sel)
  const reload = () => {
    t.reload()
    stats.reload()
    sessions.reload()
  }
  const find = useFindCauses(reload)

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && !open && setSel(null)
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [open])

  if (graph.error) return <Problem {...explain(graph.error, "Couldn't load the agent graph")} onRetry={graph.reload} />
  if (!graph.data) return <div className="empty-teach">Loading…</div>
  const statBy = Object.fromEntries((stats.data?.agents ?? []).map((a) => [a.node, a]))
  const nodes = graph.data.nodes.map((n) => {
    const s = statBy[n.id]
    if (n.role !== 'node') return n
    const caused = s?.times_blamed ?? 0
    return {
      ...n,
      kind: canvasKind(kinds, n.id),
      duration: s?.avg_duration_ms != null && !caused ? fmtMs(s.avg_duration_ms) : undefined,
      meta: caused ? `caused ${caused} failure${caused === 1 ? '' : 's'}` : kinds[n.id] ? undefined : '',
    }
  })
  const badges = Object.fromEntries((stats.data?.agents ?? []).filter((a) => a.times_blamed > 0).map((a) => [a.node, a.times_blamed]))
  const list = t.tests ?? []
  const agents = nodes.filter((n) => n.role === 'node')
  const broke = (node: string) =>
    (t.diagnoses ?? [])
      .filter((d) => d.status === 'found' && d.minimal_sets.flat().includes(node))
      .flatMap((d) => {
        const test = list.find((x) => x.runs.some((r) => r.thread_id === d.thread_id))
        return test ? [{ test, thread: d.thread_id }] : []
      })
  const pick = (x: TestRow) => goTo(runPath(x.run.thread_id))
  const findAll = () => {
    const items = list.filter((x) => x.group === 'broke' && !x.diagnosis && x.good).map((x) => ({ team: team.assistant_id, failed: x.run.thread_id, good: x.good!.thread_id }))
    void find.start(items)
  }
  const canvasPane = (
    <Canvas nodes={nodes} edges={graph.data.edges} badges={badges} selected={sel} onSelect={setSel} onOpen={(n) => agents.some((a) => a.id === n) && setOpen(n)}>
      {t.error ? <Problem {...explain(t.error, "Couldn't load the tests")} onRetry={t.reload} /> : <SessionStrip tests={list} sessions={sessions.data} find={find} onFind={findAll} loading={t.loading} run={<RunTests graph={team.graph_id} onDone={reload} />} />}
    </Canvas>
  )
  const left = hidden ? undefined : t.loading ? <div className="empty-note">Loading tests…</div> : <TestsPanel tests={list} onPick={pick} onHide={() => setHidden(true)} />
  return (
    <>
      <Workspace
        left={left}
        inspector={sel ? <AgentPanel node={sel} kind={kinds[sel]} stat={statBy[sel]} calls={calls.data} broke={broke(sel)} onClose={() => setSel(null)} onOpen={() => setOpen(sel)} /> : undefined}
      >
        {hidden ? <button className="icon-btn" style={{ position: 'absolute', left: 12, bottom: 12, zIndex: 6 }} aria-label="Show tests panel" title="Show tests panel" onClick={() => { setHidden(false); setSel(null) }}><Icon name="tests" size="sm" /></button> : null}
        {canvasPane}
      </Workspace>
      {open && newest ? <AgentDetails runId={newest} goodRunId={null} node={open} mode="this" onMode={() => {}} onNav={(n) => setOpen(n)} onClose={() => setOpen(null)} /> : null}
      {open && !newest ? <Problem what="There is no recorded run to open details from." fix="Run your tests once (`sherlock test`); then the details show up here." onRetry={() => setOpen(null)} /> : null}
    </>
  )
}

const FILTERS = [['all', 'All'], ['broke', 'Broke'], ['ref', 'Needs a correct answer'], ['pass', 'Passing']] as const

/** `/tests`: every test and its latest result. */
function TestsTable({ team }: { team: Team }) {
  const t = useTests(team.assistant_id)
  const [f, setF] = useState<(typeof FILTERS)[number][0]>('all')
  if (t.error) return <Problem {...explain(t.error, "Couldn't load the tests")} onRetry={t.reload} />
  if (!t.tests) return <div className="empty-teach">Loading…</div>
  const match = (x: TestRow) => f === 'all' || (f === 'broke' ? x.group === 'broke' || x.group === 'unknown' : x.group === f)
  const count = (k: string) => t.tests!.filter((x) => (k === 'all' ? true : k === 'broke' ? x.group === 'broke' || x.group === 'unknown' : x.group === k)).length
  return (
    <div className="pp-tests">
      <h1>Tests</h1>
      <p className="lead">Every test and its latest result.</p>
      <p><RunTests graph={team.graph_id} onDone={t.reload} /></p>
      {t.tests.length === 0 ? <div className="empty-teach">No tests yet. Run <code className="mono">sherlock test</code> and they show up here.</div> : (
        <>
          <div className="fchips">{FILTERS.map(([k, l]) => <button key={k} className="fchip sm" aria-pressed={f === k} onClick={() => setF(k)}>{l} <span className="c">{count(k)}</span></button>)}</div>
          <table className="t">
            <thead><tr><th>Test</th><th style={{ width: 170 }}>Latest result</th><th style={{ width: 230 }}>Caused by</th></tr></thead>
            <tbody>
              {t.tests.filter(match).map((x) => (
                <tr key={x.key} className="clk" onClick={() => goTo(runPath(x.run.thread_id))}>
                  <td><StatusIcon s={iconFor(x.group)} /> {x.name}</td>
                  <td>{x.group === 'pass' ? 'Passing' : x.group === 'ref' ? 'Needs a correct answer' : 'Broke'}</td>
                  <td>{x.cause.length ? x.line.replace(' caused it', '') : x.group === 'unknown' ? "Can't tell" : x.group === 'broke' ? 'Not diagnosed' : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  )
}
