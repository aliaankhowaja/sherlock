import { Kv, RunError } from './Kv'
import { differingKeys, inlineDiff, textOf, type Seg } from './diff'
import Marked from './Marked'
import type { RunStep } from './model'
import { KIND_LABEL } from './terms'

function Cell({ text, segs, tag }: { text?: string; segs?: Seg[]; tag: 'ins' | 'del' }) {
  if (text === undefined) return <div className="diff-v muted">(absent)</div>
  return <div className="diff-v mono" title={text}><Marked segs={segs ?? [{ text, changed: false }]} tag={tag} max={400} /></div>
}

/** One blamed agent: whether its input matched the passing run, then only the output fields that differ. */
export default function AgentCard({ node, step, good }: { node: string; step?: RunStep; good?: RunStep }) {
  const kind = step?.kind ?? good?.kind
  const inputKeys = step && good ? differingKeys(step.input, good.input) : []
  const outKeys = step && good && !step.error ? differingKeys(good.output, step.output) : []
  let summary: string
  if (!step) summary = 'This agent did not run in this run.'
  else if (!good) summary = 'This agent did not run in the passing run.'
  else if (inputKeys.length > 0) summary = `Its input was also different: ${inputKeys.join(', ')}`
  else summary = `Same input as the passing run, ${step.error ? 'but it raised an error' : 'different output'}`
  return (
    <article className="agent">
      <header className="agent-head">
        <h3 className="mono">{node}</h3>
        {kind && <span className="chip-kind">{KIND_LABEL[kind]}</span>}
      </header>
      <p className="agent-input">{summary}</p>
      {step && good && (
        <div className="diff">
          <div className="diff-h">Passing run</div>
          <div className="diff-h">This run</div>
          {step.error ? (
            <>
              <div className="diff-v">{good.output ? <Kv data={good.output} /> : <span className="muted">no output</span>}</div>
              <div className="diff-v"><RunError text={step.error} /></div>
            </>
          ) : (
            outKeys.map((k) => {
              const g = textOf(good.output, k)
              const t = textOf(step.output, k)
              const d = g !== undefined && t !== undefined ? inlineDiff(g, t) : null
              return (
                <div key={k} className="diff-row">
                  <div className="diff-k mono">{k}</div>
                  <Cell text={g} segs={d?.a} tag="del" />
                  <Cell text={t} segs={d?.b} tag="ins" />
                </div>
              )
            })
          )}
          {!step.error && outKeys.length === 0 && <p className="diff-none muted small">Its recorded output is the same as in the passing run.</p>}
        </div>
      )}
      {step && (
        <details className="agent-full">
          <summary>Show full input and output</summary>
          <h4>Input in this run</h4>
          <Kv data={step.input} diff={good?.input} />
          <h4>Output in this run</h4>
          {step.error ? <RunError text={step.error} /> : <Kv data={step.output} diff={good?.output} />}
        </details>
      )}
    </article>
  )
}
