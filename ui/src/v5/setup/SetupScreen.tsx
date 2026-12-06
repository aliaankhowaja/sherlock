import { useState } from 'react'
import { useJson, type ProjectInfo } from '../lib/api'
import type { TestRunResult } from '../lib/model'
import { ThemeToggle } from '../shell/ThemeToggle'
import { Frame } from './Frame'
import { Cmd, ErrorNote, SIcon } from './parts'
import { useAppGraph } from './appgraph'
import type { AgentKind } from './logic'
import { StepFind } from './StepFind'
import { StepInputs } from './StepInputs'
import { StepRun } from './StepRun'
import { StepBaseline } from './StepBaseline'
import './setup.css'

const STEPS = ['Find your app', 'Add test inputs', 'Run them once', 'Your baseline']

/** What step 3 leaves for step 4. */
export interface Finished {
  result: TestRunResult
  kinds: Record<string, AgentKind>
  calls: number
}

export function SetupScreen() {
  const project = useJson<ProjectInfo>('/api/project')
  const [step, setStep] = useState(1)
  const [dir, setDir] = useState(1)
  const [picked, setPicked] = useState<string | null>(null)
  const [job, setJob] = useState<number | null>(null)
  const [fin, setFin] = useState<Finished | null>(null)

  const p = project.data
  const graphs = p?.graphs ?? []
  const graph = picked ?? (graphs.length === 1 ? graphs[0].name : null)
  const ag = useAppGraph(graph, step === 1 && !!p?.enabled && !!p.langgraph_json?.found)

  const go = (n: number) => {
    setDir(n >= step ? 1 : -1)
    setStep(n)
  }
  const start = { dir, step }

  let body
  if (project.error) {
    body = (
      <Frame {...start} title="Sherlock's server is not answering." primary={{ label: 'Check again', onClick: project.reload }}>
        <div className="narrow u-above"><ErrorNote error={project.error} own /></div>
      </Frame>
    )
  } else if (!p) {
    body = <Frame {...start} title="Looking for your project..."><p className="u-sub" aria-busy="true">One moment.</p></Frame>
  } else if (!p.enabled) {
    body = (
      <Frame {...start} title="Start Sherlock inside your project." primary={{ label: "I've started it, check again", onClick: project.reload }}>
        <div className="narrow">
          <p className="u-sub">Sherlock has to run from your project folder so it can find your app.</p>
          <div className="stack">
            <h2>In a terminal, go to your project folder and run</h2>
            <Cmd text="sherlock ui" />
            <p className="u-small">Prefer to be asked questions in the terminal? Run <code>sherlock init</code> instead.</p>
            <p className="tiny">A browser can't look at your disk. The <code>sherlock</code> program running in your folder does, and shows what it finds here.</p>
          </div>
        </div>
      </Frame>
    )
  } else if (step === 1) {
    body = <StepFind {...start} project={p} reloadProject={project.reload} graphs={graphs} graph={graph} setPicked={setPicked} ag={ag} next={() => go(2)} />
  } else if (step === 2) {
    body = <StepInputs {...start} project={p} reloadProject={project.reload} graph={graph!} ag={ag} back={() => go(1)} next={() => go(3)} />
  } else if (step === 3) {
    body = <StepRun {...start} project={p} graph={graph!} ag={ag} job={job} setJob={setJob} fin={fin} setFin={setFin} back={() => go(2)} next={() => go(4)} />
  } else {
    body = <StepBaseline {...start} project={p} fin={fin} ag={ag} back={() => go(3)} />
  }

  const cur = p?.enabled ? step : 0
  return (
    <div className="u-su">
      <header className="su-head">
        <div className="su-brand">
          <img className="su-logo l" src="/logo.svg" alt="" />
          <img className="su-logo d" src="/logo-tile.svg" alt="" />
          Sherlock
        </div>
        <nav aria-label="Setup steps">
          <ol className="stp">
            {STEPS.map((t, i) => {
              const n = i + 1
              const c = n < cur ? 'done' : n === cur ? 'u-cur' : 'todo'
              return (
                <li key={t} className={c}>
                  <button type="button" disabled={c !== 'done'} aria-current={c === 'u-cur' ? 'step' : undefined} onClick={() => go(n)}>
                    <span className="u-dot">{c === 'done' ? <SIcon name="check" /> : n}</span>
                    <span className="u-lbl">{t}</span>
                  </button>
                </li>
              )
            })}
          </ol>
        </nav>
        <div className="su-aid"><ThemeToggle /></div>
      </header>
      {body}
    </div>
  )
}
