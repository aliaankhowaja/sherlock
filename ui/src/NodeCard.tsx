import { nodeName, type GNode, type RunStep } from './model'
import { Kv, RunError } from './Kv'
import { KIND_LABEL, STATUS_LABEL, plain } from './terms'

/** Everything known about one agent: what it is, what it got and gave, and what the replays say about it. */
export default function NodeCard({ node, step, good, checkFailed }: { node: GNode | undefined; step?: RunStep; good?: RunStep; checkFailed?: boolean }) {
  if (!node) return <p className="muted">Unknown agent.</p>
  const v = node.verdict
  const ranOk = !!step && !step.error
  const outputDiffers = ranOk && !!good && !!step && JSON.stringify(good.output) !== JSON.stringify(step.output)
  return (
    <div className="card">
      <h4 className="card-head">
        <span className="mono">{node.id}</span>
        <span className="chip-kind">{node.kind ? KIND_LABEL[node.kind] : 'kind not recorded'}</span>
      </h4>
      {node.status && (
        <div className={`card-verdict st-${node.status}`}>
          <b>{STATUS_LABEL[node.status]}</b>
          {node.reason && <p>{plain(node.reason)}</p>}
          {!!v?.trials.length && <p>Restored in replay {v.trials.join(', ')}.</p>}
        </div>
      )}
      <dl className="facts">
        {node.faults.length > 0 && (
          <>
            <dt>Fault flags</dt>
            <dd>{node.faults.map((f) => <code key={f}>{f}</code>)}</dd>
          </>
        )}
        {step?.input_from.length ? (
          <>
            <dt>Input came from</dt>
            <dd>{step.input_from.map((s) => `${nodeName(s.node)} (${s.keys.join(', ')})`).join('; ')}</dd>
          </>
        ) : null}
      </dl>
      {outputDiffers && <p className="ok-differs"><b>Output differs from the passing run.</b></p>}
      {ranOk && checkFailed && !outputDiffers && <p className="ok-differs"><b>Check failed downstream.</b></p>}
      {step ? (
        <>
          <h5>Input in this run</h5>
          <Kv data={step.input} fresh={step.changed} />
          <h5>Output in this run</h5>
          {step.error ? <RunError text={step.error} /> : <Kv data={step.output} diff={good ? good.output : undefined} />}
        </>
      ) : (
        <p className="muted small">This agent did not run in this run.</p>
      )}
    </div>
  )
}
