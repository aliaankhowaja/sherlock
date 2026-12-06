import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, errorText, type ProjectInfo } from '../lib/api'
import { useJob } from '../lib/jobs'
import { Frame, type Primary } from './Frame'
import { AgentPanel } from './AgentPanel'
import { ErrorNote, Note, SIcon } from './parts'
import { SetupGraph } from './SetupGraph'
import { countCalls, kindsFromCalls, plural, runView, runningAgent, type RunEvent } from './logic'
import type { Finished } from './SetupScreen'
import type { AppGraph } from './appgraph'

interface Props {
  dir: number
  step: number
  project: ProjectInfo
  graph: string
  ag: AppGraph
  job: number | null
  setJob: (id: number) => void
  fin: Finished | null
  setFin: (f: Finished | null) => void
  back: () => void
  next: () => void
}

export function StepRun(p: Props) {
  const n = p.project.inputs?.tests ?? 0
  const [err, setErr] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const begin = async () => {
    setStarting(true)
    setErr(null)
    try {
      p.setFin(null)
      p.setJob(await api.testsRun(p.graph)) // always send the graph: the server rejects a bodyless request
    } catch (e) {
      setErr(errorText(e))
    } finally {
      setStarting(false)
    }
  }
  if (p.job === null) {
    return (
      <Frame
        dir={p.dir} step={p.step} title="Run them once."
        sub={`This is the only step that calls your models and APIs for real: ${plural(n, 'run')}. Sherlock records them so it never needs to again.`}
        back={p.back} primary={{ label: `Run ${plural(n, 'test')}`, icon: 'play', onClick: begin, disabled: starting || n === 0 }} hint={n === 0 ? 'There are no tests yet. Go back and add some.' : ''}
      >
        <div className="su-hero"><SetupGraph agents={p.ag.agents} edges={p.ag.edges} label={`Your agents: ${p.ag.agents.map((a) => a.name).join(', ')}`} /></div>
        {err && <div className="narrow u-above"><ErrorNote error={err} /></div>}
      </Frame>
    )
  }
  return <RunBody key={p.job} {...p} jobId={p.job} total={n} again={begin} startErr={err} />
}

function RunBody({ dir, step, ag, jobId, total: planned, fin, setFin, back, next, again, startErr }: Props & { jobId: number; total: number; again: () => void; startErr: string | null }) {
  const { job, error } = useJob(jobId)
  const events = (job?.events ?? []) as unknown as RunEvent[]
  const [shown, setShown] = useState(0)
  const [paused, setPaused] = useState(false)
  const [sel, setSel] = useState<string | null>(null)
  const [selTest, setSelTest] = useState<number | null>(null)
  const [popLeft, setPopLeft] = useState(0)
  const [callsErr, setCallsErr] = useState<string | null>(null)
  const hero = useRef<HTMLDivElement>(null)

  const order = useMemo(() => ag.agents.map((a) => a.id), [ag.agents])
  const state = job?.state
  const finished = !!job && state !== 'running'
  const eff = fin ? events.length : Math.min(shown, events.length) // a finished run seen before is not replayed
  const caught = eff >= events.length
  const frozen = paused && !finished // the view catches up by itself once the run is over
  const phase = finished && caught ? (state === 'done' ? 'done' : 'failed') : 'running'
  const view = runView(events, eff)
  const cur = view.current
  const total = view.total || planned

  // Replay the events one by one so a fast run is still visible; reduced motion shows each at once.
  useEffect(() => {
    if (frozen || caught) return
    const slow = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const t = window.setTimeout(() => setShown(eff + 1), slow ? 45 : 0)
    return () => window.clearTimeout(t)
  }, [frozen, caught, eff])

  // When the run is done, learn each agent's kind from the calls Sherlock recorded.
  const result = job?.result
  useEffect(() => {
    if (state !== 'done' || !result || fin) return
    let stop = false
    const ids = result.results.map((r) => r.thread_id).filter(Boolean).slice(0, 20)
    Promise.all(ids.map((t) => api.runCalls(t))).then(
      (views) => !stop && setFin({ result, kinds: kindsFromCalls(order, views), calls: countCalls(views) }),
      (e) => {
        if (stop) return
        setCallsErr(errorText(e))
        setFin({ result, kinds: {}, calls: 0 })
      },
    )
    return () => {
      stop = true
    }
  }, [state, result, fin, order, setFin])

  const doneIds = cur ? ['__start__', ...cur.nodes, ...(cur.state === 'run' ? [] : cur.state === 'done' ? ['__end__'] : [])] : []
  const running = cur && cur.state !== 'done' && phase === 'running' ? runningAgent(order, ag.edges, cur.nodes) : null
  const bad = view.rows.filter((r) => r.state === 'bad')
  const finishedRows = view.rows.filter((r) => r.state !== 'run').length
  const pct = phase === 'done' ? 100 : total ? ((finishedRows + (cur?.state === 'run' && order.length ? cur.nodes.length / order.length : 0)) / total) * 100 : 0
  const allGood = phase === 'done' && bad.length === 0
  const names = Object.fromEntries(ag.agents.map((a) => [a.id, a.name]))
  const kinds = fin && Object.keys(fin.kinds).length ? fin.kinds : null

  const pick = (id: string) => {
    setPaused(true)
    if (sel === id) return setSel(null)
    setSel(id)
    const sv = hero.current?.querySelector('svg')
    if (hero.current && sv) {
      const vb = sv.viewBox.baseVal
      const gw = Math.min(sv.clientWidth, (sv.clientHeight * vb.width) / vb.height)
      setPopLeft(hero.current.clientWidth / 2 + gw / 2 + 28) // right of the drawn graph
    }
  }

  let line: ReactNode
  if (phase === 'done' && !bad.length) line = `${total} of ${total} ran`
  else if (phase === 'done') line = <span className="badc">{total - bad.length} of {total} ran. {plural(bad.length, 'test')} did not finish.</span>
  else if (phase === 'failed') line = <span className="badc">{bad.length ? `${plural(bad.length, 'test')} did not finish.` : 'The run stopped before it finished.'}</span>
  else if (!cur) line = 'Starting your app and the first test...'
  else line = `${cur.index} of ${total} · ${cur.id}${frozen ? ' · paused' : ''}`

  let primary: Primary
  let hint = ''
  if (phase === 'running') primary = { label: frozen ? 'Paused' : 'Running...', disabled: true }
  else if (phase === 'failed') primary = { label: 'Run again', icon: 'play', onClick: again }
  else {
    primary = { label: 'Continue', onClick: next, disabled: !fin, arrow: true }
    hint = fin?.calls ? `${fin.calls} calls recorded. Your app is not called again.` : ''
  }

  const selRow = sel ? (view.rows.find((r) => r.index === (selTest ?? cur?.index)) ?? cur) : null
  const title = allGood ? 'All done.' : phase !== 'running' ? 'Some tests did not finish.' : 'Run them once.'
  const sub = allGood
    ? 'Every call is recorded, so Sherlock does not need to call your app again.'
    : `This is the only step that calls your models and APIs for real: ${plural(total, 'run')}. Sherlock records them so it never needs to again.`
  const cap = allGood
    ? <>Sherlock learned which agents call a model or a service from the recorded calls.<span>Click an agent to see its input and output.</span></>
    : phase === 'running' && cur && !view.haveNodes
      ? <>This engine reports progress per test only, so the agents are not lit up.</>
      : phase === 'running' && view.haveNodes ? <span>Click an agent to pause and see its input and output.</span> : null

  return (
    <Frame dir={dir} step={step} title={title} sub={sub} back={back} primary={primary} hint={hint}>
      <div ref={hero} className={`su-hero ${sel ? 'open' : ''}`}>
        <SetupGraph
          agents={ag.agents} edges={ag.edges} fin={doneIds} cur={running} curBad={cur?.state === 'bad'} allOk={allGood} kinds={kinds}
          selected={sel} onPick={view.haveNodes || phase === 'done' ? pick : undefined} paused={frozen}
          tag={running && cur ? `${cur.id} · ${names[running]}...` : null}
          label={`Your agents in the order they run: ${ag.agents.map((a) => a.name).join(', ')}`}
        />
        {sel && (
          <AgentPanel
            agent={sel} name={names[sel] ?? sel} kind={kinds?.[sel] ?? null} rows={view.rows} test={selRow ?? null}
            onTest={setSelTest} onClose={() => setSel(null)} style={{ left: popLeft, maxHeight: 'min(520px, calc(100vh - 340px))' }}
          />
        )}
      </div>
      <p className="su-cap">{cap}</p>
      <div className="narrow u-above">
        {(phase === 'failed' || (bad.length > 0 && phase === 'done')) && (
          <Note icon="alert" tone="bad">
            <p><b>{bad.length ? `${plural(bad.length, 'test')} could not run: ${bad.slice(0, 3).map((r) => r.id).join(', ')}${bad.length > 3 ? ` and ${bad.length - 3} more` : ''}.` : (job?.error ?? 'The run stopped.')}</b></p>
            <p className="u-small">The usual cause is an error inside one of your agents, or a service your app calls that did not answer. Look at the terminal where your app runs, fix it, then run again.</p>
          </Note>
        )}
        {error && <ErrorNote error={error} />}
        {startErr && <ErrorNote error={startErr} />}
        {callsErr && <ErrorNote error={`Could not read the recorded calls: ${callsErr}`} extra={<p className="u-small">Agents are shown without their kind. Everything else still works.</p>} />}
      </div>
      <div className="prog">
        <div className="plr">
          <div className="pl" aria-live="polite">{line}</div>
          {phase === 'running' && view.haveNodes && (
            <button className="btn sm" type="button" onClick={() => setPaused(!paused)}>
              <SIcon name={frozen ? 'play' : 'pause'} />{frozen ? 'Resume' : 'Pause view'}
            </button>
          )}
        </div>
        <div className={`u-bar ${bad.length && finished ? 'u-bad' : allGood ? 'fin' : ''}`}><i style={{ width: `${pct}%` }} /></div>
        {frozen && <p className="tiny su-keep">Only this view is paused. Your tests keep running.</p>}
        <details className="pd">
          <summary>Show each test<SIcon name="down" size="sm" /></summary>
          <div className="su-rl">
            {view.rows.map((r) => (
              <div key={r.index} className={`rr ${r.state === 'run' ? 'run' : r.state}`}>
                {r.state === 'run' ? <span className="u-spin" /> : <SIcon name={r.state === 'bad' ? 'x' : 'check'} />}
                <span>{r.id}</span>
              </div>
            ))}
            {total > view.rows.length && <div className="rr"><span className="ring" /><span>{plural(total - view.rows.length, 'more test')} waiting</span></div>}
          </div>
        </details>
      </div>
    </Frame>
  )
}
