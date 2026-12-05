import { when, short, type Diagnosis } from './api'
import AgentCard from './AgentCard'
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

/** The answer: one sentence, how it was proven, and which passing run it was compared with. */
function CauseCard({ d, goodRun }: { d: Diagnosis; goodRun?: RunSummary }) {
  const s = d.summary
  const found = s.status === 'found' && s.minimal_sets.length > 0
  const replays = s.trials_used ?? d.artifact.trials?.length ?? 0
  const goodId = d.artifact.known_good_source?.thread_id
  const goodAt = goodRun?.created_at ?? d.artifact.known_good_source?.created_at
  return (
    <section className={`cause ${found ? 'is-found' : 'is-abstain'}`} aria-label="Cause">
      <h2 className="eyebrow">{found ? 'Cause' : 'No cause found'}</h2>
      <p className="cause-sentence">{causeSentence(s)}</p>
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
export default function Diagnosed({ d, fRun, gRun, goodRun }: { d: Diagnosis; fRun: StepsView | null; gRun: StepsView | null; goodRun?: RunSummary }) {
  const blamed = [...new Set(d.summary.minimal_sets.flat())]
  const tabs: TabDef[] = [
    { id: 'pipeline', label: 'Pipeline', render: () => <Pipeline d={d} fRun={fRun} gRun={gRun} /> },
    { id: 'steps', label: 'Steps', render: () => <Steps d={d} fRun={fRun} gRun={gRun} /> },
    { id: 'proof', label: 'Proof', render: () => <Proof d={d} /> },
  ]
  return (
    <>
      <CauseCard d={d} goodRun={goodRun} />
      {d.summary.status === 'found' && blamed.length > 0 && (
        <section className="agents" aria-label="Agents that caused the failure">
          {blamed.map((n) => <AgentCard key={n} node={n} step={stepOf(fRun, n)} good={stepOf(gRun, n)} />)}
        </section>
      )}
      <Tabs tabs={tabs} label="Run details" />
    </>
  )
}
