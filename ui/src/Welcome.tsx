import { upstream, type Summary } from './api'
import Verdict from './Verdict'

/** First screen: a finished two-cause verdict when the server has one. Otherwise say what is missing. */
export default function Welcome({
  diagnoses,
  loading,
  error,
  teamsError,
  onStart,
  onReplay,
  onDiagnose,
  onVerdict,
}: {
  diagnoses: Summary[]
  loading: boolean
  error: string | null
  teamsError: string | null
  onStart: () => void
  onReplay: (id: string) => void
  onDiagnose: (id: string) => void
  onVerdict: (id: string) => void
}) {
  const live =
    diagnoses.find((d) => d.status === 'found' && d.minimal_sets.some((s) => s.length >= 2)) ??
    diagnoses.find((d) => d.status === 'found') ??
    diagnoses[0]

  if (loading) {
    return (
      <div className="screen blank">
        <p className="eyebrow">Loading</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="screen blank">
        <p className="eyebrow">Server</p>
        <p className="error-line">{upstream(error)}</p>
      </div>
    )
  }

  if (!live) {
    return (
      <div className="screen blank">
        <p className="eyebrow">No verdict on disk</p>
        {teamsError ? (
          <p className="error-line">{upstream(teamsError)}</p>
        ) : (
          <p className="muted">Record the example teams with <code>make demo</code>, then reload.</p>
        )}
        <button type="button" className="btn-primary" onClick={onStart}>Pick a run anyway</button>
      </div>
    )
  }

  return (
    <div className="screen welcome">
      <div className="welcome-head">
        <div className="actions">
          <button type="button" onClick={() => onVerdict(live.thread_id)}>Open this case</button>
          <button type="button" className="btn-primary" onClick={onStart}>Try your own run</button>
        </div>
      </div>
      <Verdict failed={live.thread_id} onDiagnose={() => onDiagnose(live.thread_id)} onReplay={() => onReplay(live.thread_id)} />
    </div>
  )
}
