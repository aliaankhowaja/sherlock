import { nodeName, type GNode, type RunStep } from './model'
import { Kv, RunError } from './Kv'
import { STATUS_LABEL, plain } from './terms'

const KIND_LABEL: Record<string, string> = {
  deterministic: 'Deterministic code',
  llm: 'LLM call',
  tool: 'Tool call',
}

/** Everything known about one node: what it is, what it got and gave, and what the verdict says about it. */
export default function NodeCard({ node, step, good, checkFailed, g1Score }: { node: GNode | undefined; step?: RunStep; good?: RunStep; checkFailed?: boolean; g1Score?: number | null }) {
  if (!node) return <p className="muted">Unknown node.</p>
  const v = node.verdict
  const ranOk = !!step && !step.error
  const outputDiffers = ranOk && !!good && !!step && JSON.stringify(good.output) !== JSON.stringify(step.output)
  return (
    <div className="card">
      <h4 className="card-head">
        {node.id}
        <span className="chip-kind">{node.kind ? KIND_LABEL[node.kind] : 'kind not recorded'}</span>
      </h4>
      {node.status && (
        <div className={`card-verdict st-${node.status}`}>
          <b>{v?.pruned ? 'Not tested' : STATUS_LABEL[node.status]}</b>
          {node.reason && <p>{plain(node.reason)}</p>}
          {!!v?.trials.length && <p>Trials that restored it: {v.trials.map((n) => `#${n}`).join(', ')}.</p>}
          {v && (
            <p className="muted small">
              {v.on_path ? 'On the recorded path.' : 'Off the recorded path.'}
              {v.tested ? ' Tested in a trial.' : ' Not tested in a trial.'}
              {v.pruned ? ` Pruned: ${v.pruned}.` : ''}
            </p>
          )}
          {g1Score != null && <p className="muted small">G1 {g1Score.toFixed(2)}</p>}
        </div>
      )}
      <dl className="facts">
        {node.faults.length > 0 && (
          <>
            <dt>Fault flags</dt>
            <dd>{node.faults.map((f) => <code key={f}>{f}</code>)}</dd>
          </>
        )}
        {v?.restore != null && (
          <>
            <dt>Restored from</dt>
            <dd><code>{JSON.stringify(v.restore)}</code></dd>
          </>
        )}
        {!!v?.clues.length && (
          <>
            <dt>Clues</dt>
            <dd>
              <ul>{v.clues.map((c) => <li key={c}>{plain(c)}</li>)}</ul>
            </dd>
          </>
        )}
        {step?.input_from.length ? (
          <>
            <dt>Input came from</dt>
            <dd>{step.input_from.map((s) => `${nodeName(s.node)} (${s.keys.join(', ')})`).join('; ')}</dd>
          </>
        ) : null}
      </dl>
      {outputDiffers && <p className="ok-differs"><b>Output differs from the known-good run.</b></p>}
      {ranOk && checkFailed && !outputDiffers && <p className="ok-differs"><b>Check failed downstream.</b></p>}
      {step ? (
        <>
          <h5>Input in the failed run</h5>
          <Kv data={step.input} fresh={step.changed} />
          <h5>Output in the failed run</h5>
          {step.error ? <RunError text={step.error} /> : <Kv data={step.output} diff={good ? good.output : undefined} />}
        </>
      ) : (
        <p className="muted small">This node did not run in the recorded failed run.</p>
      )}
    </div>
  )
}
