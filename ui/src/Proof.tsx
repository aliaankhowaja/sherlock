import type { Diagnosis, Trial } from './api'
import { Glyph } from './Kv'
import { TRIAL_LABEL, trialWhy } from './terms'

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`

function ResultIcon({ label }: { label: Trial['label'] }) {
  if (label === 'partly_helps') {
    return (
      <svg className="glyph" viewBox="0 0 10 10" aria-hidden="true">
        <circle cx="5" cy="5" r="3.6" />
        <path d="M5 1.4 A3.6 3.6 0 0 0 5 8.6 Z" fill="currentColor" />
      </svg>
    )
  }
  return <Glyph name={label === 'fixes' ? 'check' : label === 'does_not_help' ? 'cross' : 'question'} />
}

/** What else is worth saying about one replay. */
function note(t: Trial): string {
  if (t.label === 'cannot_say') return t.cassette_miss ? 'a call it needed was not recorded' : trialWhy(t.reason)
  const results = t.check?.results
  if (t.label === 'partly_helps' && results) return `${results.filter((r) => r.pass).length} of ${results.length} checks pass`
  return ''
}

/** Every replay as a sentence, then how few were needed. */
export default function Proof({ d }: { d: Diagnosis }) {
  const trials = d.artifact.trials ?? []
  const g = d.artifact.gate_summary
  const replays = g?.g3_trials ?? trials.length
  const facts = [
    typeof g?.nodes_total === 'number' ? `${plural(g.nodes_total, 'agent')} ran` : '',
    typeof g?.g0_flagged === 'number' ? `${g.g0_flagged.toLocaleString()} looked different from the passing run` : '',
    `${plural(replays, 'replay')} ${d.summary.status === 'found' ? 'needed' : 'tried'}`,
  ].filter(Boolean)
  return (
    <div className="proof">
      <p className="proof-sum">{facts.join(' · ')}</p>
      <p className="muted small">A replay restores one or more agents to their behaviour in the passing run and re-runs the rest from the recording. Agents that looked different were tried first.</p>
      <ol className="proof-list">
        {trials.map((t) => (
          <li key={t.n} className={`pr pr-${t.label}`}>
            <span className="pr-icon"><ResultIcon label={t.label} /></span>
            <span className="pr-text">
              Restored <b className="mono">{t.restored.join(' + ')}</b> → <span className="pr-result">{TRIAL_LABEL[t.label].toLowerCase()}</span>
              {note(t) && <span className="muted"> ({note(t)})</span>}
            </span>
            {t.elapsed_s !== undefined && <span className="pr-time mono">{t.elapsed_s.toFixed(1)} s</span>}
          </li>
        ))}
      </ol>
    </div>
  )
}
