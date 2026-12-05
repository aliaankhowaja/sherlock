import { useState } from 'react'
import { upstream, useJson, type Diagnosis } from './api'
import Graph from './Graph'
import type { GraphView, StepsView } from './model'
import NodeCard from './NodeCard'
import { differing, stepOf } from './script'

/** The graph with the cause marked. Clicking an agent opens its details below. */
export default function Pipeline({ d, fRun, gRun }: { d: Diagnosis; fRun: StepsView | null; gRun: StepsView | null }) {
  const graph = useJson<GraphView>(`/api/diagnoses/${encodeURIComponent(d.summary.thread_id)}/graph`)
  const [sel, setSel] = useState<string | null>(null)
  if (graph.loading) return <p className="muted">Loading the pipeline…</p>
  if (graph.error || !graph.data) return <p className="error-line" role="alert">{upstream(graph.error ?? 'The pipeline did not load.')}</p>
  return (
    <div className="pipeline">
      <div className="graph-frame">
        <Graph graph={graph.data} verdict diff={differing(fRun, gRun)} selected={sel} onSelect={(n) => setSel(n === sel ? null : n)} />
      </div>
      {sel ? (
        <section className="inspect-panel" aria-label={`Agent ${sel}`}>
          <button type="button" className="inspect-close" onClick={() => setSel(null)} data-noshare>Close</button>
          <NodeCard node={graph.data.nodes.find((n) => n.id === sel)} step={stepOf(fRun, sel)} good={stepOf(gRun, sel)} checkFailed={d.artifact.check?.pass === false} />
        </section>
      ) : (
        <p className="muted small">Select an agent to see what it received and produced.</p>
      )}
    </div>
  )
}
