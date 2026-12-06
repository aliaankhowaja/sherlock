import { useEffect, useState, type CSSProperties } from 'react'
import { api, errorText } from '../lib/api'
import { hl } from '../lib/hl'
import type { StepsView } from '../lib/model'
import { SIcon } from './parts'
import { KIND_LABEL, plain, type AgentKind, type TestRow } from './logic'

const cache = new Map<string, Promise<StepsView>>()

function load(tid: string) {
  let p = cache.get(tid)
  if (!p) {
    p = api.runSteps(tid)
    p.catch(() => cache.delete(tid)) // a failure is retried on the next click
    cache.set(tid, p)
  }
  return p
}

function useSteps(tid: string | null) {
  const [s, set] = useState<{ tid: string; data?: StepsView; error?: string } | null>(null)
  useEffect(() => {
    if (!tid) return
    let stop = false
    load(tid).then((data) => !stop && set({ tid, data }), (e) => !stop && set({ tid, error: errorText(e) }))
    return () => {
      stop = true
    }
  }, [tid])
  return tid && s?.tid === tid ? s : null
}

const json = (v: unknown) => <pre className="snip su-pj" dangerouslySetInnerHTML={{ __html: hl(JSON.stringify(v, null, 2), 'json') }} />

/** One agent's real input and output for one test, read from the app's recorded steps. */
export function AgentPanel({ agent, name, kind, rows, test, onTest, onClose, style }: {
  agent: string
  name: string
  kind: AgentKind | null
  rows: TestRow[]
  test: TestRow | null
  onTest: (index: number) => void
  onClose: () => void
  style: CSSProperties
}) {
  const finished = !!test && test.nodes.includes(agent)
  const steps = useSteps(finished ? test!.thread_id : null)
  const step = steps?.data?.steps.filter((s) => s.node === agent).at(-1)
  return (
    <div className="su-pop open" role="dialog" aria-label={`${name}: input and output`} style={style} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="su-pph">
        <b>{name}</b>
        {kind && <span className="su-pk">{KIND_LABEL[kind]}</span>}
        <button className="btn sm ghost" type="button" aria-label="Close" onClick={onClose}><SIcon name="x" size="sm" /></button>
      </div>
      <div className="su-pw">
        Test:{' '}
        <select aria-label="Test" value={test?.index ?? ''} onChange={(e) => onTest(Number(e.target.value))}>
          {rows.map((r) => <option key={r.index} value={r.index}>{r.id}</option>)}
        </select>
      </div>
      {!finished ? (
        <p className="su-pn">This agent has not finished for this test yet.</p>
      ) : !test!.thread_id ? (
        <p className="su-pn">Nothing was recorded for this test.</p>
      ) : !steps ? (
        <p className="su-pn" aria-busy="true">Loading...</p>
      ) : steps.error ? (
        <p className="su-pn bad">{plain(steps.error).what} {plain(steps.error).fix}</p>
      ) : !step ? (
        <p className="su-pn">This agent has no recorded step in this run.</p>
      ) : (
        <>
          <div className="su-pq">Input</div>
          {json(step.input)}
          <div className="su-pq">Output</div>
          {step.error ? <p className="su-pn bad">{step.error}</p> : json(step.output)}
        </>
      )}
    </div>
  )
}
