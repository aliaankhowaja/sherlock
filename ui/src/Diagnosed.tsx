import type { MouseEvent } from 'react'
import { when, short, type Diagnosis } from './api'
import AgentCard from './AgentCard'
import Compare from './Compare'
import { alignSteps, firstDifference, pairId, type FirstDifference } from './diff'
import type { StepsView } from './model'
import { Link } from './parts'
import Pipeline from './Pipeline'
import Proof from './Proof'
import { runPath } from './route'
import { ago, type RunSummary } from './runs'
import { stepOf } from './script'
import Steps from './Steps'
import Tabs, { type TabDef } from './Tabs'
import { causeSentence } from './terms'

/** Open the Compare tab on the first difference. Tabs and Compare follow the URL on popstate. */
function openCompare(e: MouseEvent<HTMLAnchorElement>, first: FirstDifference) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
  e.preventDefault()
  const url = new URL(window.location.href)
  url.searchParams.set('tab', 'compare')
  url.searchParams.set('step', pairId(first.pair))
  window.history.pushState(null, '', url)
  window.dispatchEvent(new PopStateEvent('popstate'))
  document.querySelector('.tabs')?.scrollIntoView()
}

/** The answer: one sentence, how it was proven, and which passing run it was compared with. */
function CauseCard({ d, goodRun, first }: { d: Diagnosis; goodRun?: RunSummary; first: FirstDifference | null }) {
  const s = d.summary
  const found = s.status === 'found' && s.minimal_sets.length > 0
  const replays = s.trials_used ?? d.artifact.trials?.length ?? 0
  const goodId = d.artifact.known_good_source?.thread_id
  const goodAt = goodRun?.created_at ?? d.artifact.known_good_source?.created_at
  return (
    <section className={`cause ${found ? 'is-found' : 'is-abstain'}`} aria-label="Cause">
      <h2 className="eyebrow">{found ? 'Cause' : 'No cause found'}</h2>
      <p className="cause-sentence">{causeSentence(s)}</p>
      {first && (
        <p className="cause-first">
          First difference: <span className="mono">{first.node}</span> (step {first.step}) ·{' '}
          <a href={`?tab=compare&step=${encodeURIComponent(pairId(first.pair))}`} onClick={(e) => openCompare(e, first)}>Compare runs →</a>
        </p>
      )}
      <p className="cause-meta">
        {found ? 'Proven by' : 'Tried'} {replays} {replays === 1 ? 'replay' : 'replays'}
        {goodId && (
          <>
            {' · compared with the '}
            <Link to={runPath(goodId)}>passing run</Link>
            {goodAt && <span title={when(goodAt)}> from {ago(goodAt)}</span>}
            <span className="mono small"> ({short(goodId)})</span>
          </>
        )}
      </p>
    </section>
  )
}

/** A diagnosed run: cause, one card per blamed agent, then the Pipeline and Proof tabs. */
export default function Diagnosed({ d, fRun, gRun, fError, gError, goodRun }: { d: Diagnosis; fRun: StepsView | null; gRun: StepsView | null; fError: string | null; gError: string | null; goodRun?: RunSummary }) {
  const blamed = [...new Set(d.summary.minimal_sets.flat())]
  const first = fRun && gRun ? firstDifference(alignSteps(fRun.steps, gRun.steps)) : null
  const tabs: TabDef[] = [
    { id: 'pipeline', label: 'Pipeline', render: () => <Pipeline d={d} fRun={fRun} gRun={gRun} /> },
    { id: 'steps', label: 'Steps', render: () => <Steps d={d} fRun={fRun} gRun={gRun} fError={fError} gError={gError} /> },
    { id: 'compare', label: 'Compare', render: () => <Compare d={d} fRun={fRun} gRun={gRun} fError={fError} gError={gError} /> },
    { id: 'proof', label: 'Proof', render: () => <Proof d={d} /> },
  ]
  return (
    <>
      <CauseCard d={d} goodRun={goodRun} first={first} />
      {d.summary.status === 'found' && blamed.length > 0 && fRun && gRun && (
        <section className="agents" aria-label="Agents that caused the failure">
          {blamed.map((n) => <AgentCard key={n} node={n} step={stepOf(fRun, n)} good={stepOf(gRun, n)} />)}
        </section>
      )}
      <Tabs tabs={tabs} label="Run details" />
    </>
  )
}
