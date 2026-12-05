import { useState, type ReactNode, type RefObject } from 'react'
import { when, type Diagnosis } from './api'
import { downloadHtml, downloadJson } from './share'
import { expectation } from './terms'
import { STATUS_TAG, STATUS_TEXT, ago, questionOf, type RunStatus, type RunSummary } from './runs'
import type { StepsView } from './model'

/** The run's output as text, or null when it gave none. `key` is the state key the team's check reads; without it, `final_output` or `output`. */
function outputText(run: StepsView, key: string | null | undefined): string | null {
  const out = (key ? run.final_state[key] : undefined) ?? run.final_state.final_output ?? run.final_state.output
  if (out == null) return null
  return typeof out === 'string' ? out : JSON.stringify(out, null, 1)
}

/** What the run actually output, openly, cut short with a "Show all" toggle. */
function Got({ run, error, outputKey }: { run: StepsView | null; error: string | null; outputKey?: string | null }) {
  const [all, setAll] = useState(false)
  if (error) return <p className="error-line">{error}</p>
  if (!run) return <p className="muted">Loading the output…</p>
  const text = outputText(run, outputKey)
  const failedStep = run.steps.find((s) => s.error)
  if (text === null) {
    return <p className="eg-none">{failedStep ? <>The run gave no output. <span className="mono">{failedStep.node}</span> failed: <span className="mono">{failedStep.error}</span></> : 'The run gave no output.'}</p>
  }
  const long = text.split('\n').length > 7 || text.length > 500
  return (
    <>
      <pre className={`eg-out${long && !all ? ' is-cut' : ''}`}>{text}</pre>
      {long && <button type="button" className="link" aria-expanded={all} onClick={() => setAll(!all)} data-noshare>{all ? 'Show less' : 'Show all'}</button>}
    </>
  )
}

const SHOWN = 4

function ExpectedGot({ reasons, run, error, outputKey }: { reasons: string[]; run: StepsView | null; error: string | null; outputKey?: string | null }) {
  const [more, setMore] = useState(false)
  const rows = more ? reasons : reasons.slice(0, SHOWN)
  return (
    <section className="eg" aria-label="Expected and got">
      <div>
        <h2 className="eyebrow">Expected</h2>
        {reasons.length === 0 ? (
          <p className="muted">The run did not pass its check.</p>
        ) : (
          <ul className="eg-list">
            {rows.map((r, i) => {
              const e = expectation(r)
              return <li key={i}>{e.lead}{e.quoted && <> <code>{e.quoted}</code></>}</li>
            })}
          </ul>
        )}
        {reasons.length > SHOWN && (
          <button type="button" className="link" aria-expanded={more} onClick={() => setMore(!more)} data-noshare>
            {more ? 'Show fewer' : `Show ${reasons.length - SHOWN} more`}
          </button>
        )}
      </div>
      <div>
        <h2 className="eyebrow">Got</h2>
        <Got run={run} error={error} outputKey={outputKey} />
      </div>
    </section>
  )
}

/** A small menu with the two downloads. */
export function ExportMenu({ d, report }: { d: Diagnosis; report: RefObject<HTMLElement | null> }) {
  return (
    <details className="menu" data-noshare onClick={(e) => { if ((e.target as HTMLElement).closest('button')) e.currentTarget.open = false }}>
      <summary>Export</summary>
      <div className="menu-list">
        <button type="button" onClick={() => report.current && downloadHtml(report.current, d)}>Report (HTML)</button>
        <button type="button" onClick={() => downloadJson(d)}>Data (JSON)</button>
      </div>
    </details>
  )
}

/** Team, when, status and the question; for a failed run, what was expected against what it output. */
export default function RunHeader(p: {
  team: string
  run?: RunSummary
  status: RunStatus
  reasons: string[]
  steps: StepsView | null
  stepsError: string | null
  actions?: ReactNode
  children?: ReactNode
}) {
  const question = p.run ? questionOf(p.run) : ''
  const at = p.run?.created_at
  return (
    <header className="rh">
      <div className="rh-top">
        <span className="rh-team">{p.team}</span>
        {at && <span className="muted" title={when(at)}>{ago(at)}</span>}
        <span className={`tag ${STATUS_TAG[p.status]}`}>{STATUS_TEXT[p.status]}</span>
        <span className="rh-actions">{p.actions}</span>
      </div>
      {question && <h1 className="rh-question" title={question}>{question}</h1>}
      {(p.status === 'failed' || p.status === 'crashed') && <ExpectedGot reasons={p.reasons} run={p.steps} error={p.stepsError} outputKey={p.run?.output_key} />}
      {p.children}
    </header>
  )
}
