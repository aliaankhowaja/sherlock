import type { ReactNode } from 'react'
import { Icon } from '../shell/Icon'
import type { SessionRow } from '../lib/api'
import { jobProgress, type TestRow, type useFindCauses } from './tests'

type Finder = ReturnType<typeof useFindCauses>

/** The one-line session strip on top of the canvas, with "Find causes for N tests". */
export function SessionStrip({ tests, sessions, find, onFind, loading, run }: { tests: TestRow[]; sessions: SessionRow[] | null; find: Finder; onFind: () => void; loading?: boolean; run?: ReactNode }) {
  const total = tests.length
  const broke = tests.filter((t) => t.group === 'broke' || t.group === 'unknown').length
  const ref = tests.filter((t) => t.group === 'ref').length
  const undiagnosed = tests.filter((t) => t.group === 'broke' && !t.diagnosis).length
  const ordered = [...(sessions ?? [])].sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))
  const last = ordered[0]
  const prev = ordered[1]
  const pct = (s: SessionRow) => (s.runs ? Math.round((s.passed / s.runs) * 100) : null)
  const st = find.state
  if (loading) return <div className="banner pstrip"><div className="sk" style={{ height: 13, width: '44%' }} /></div>
  if (!total) {
    return (
      <div className="banner pstrip"><div className="lead"><Icon name="help" size="sm" /></div><div className="txt"><span className="h">No tests yet.</span><span className="s">Run <code className="mono">sherlock test</code> and every test shows up on the left.</span></div><div className="acts">{run}</div></div>
    )
  }
  if (!broke && !st) {
    return (
      <div className="banner pstrip calm"><div className="lead"><Icon name="focus" size="sm" /></div><div className="txt">{ref
          ? <><span className="h">{ref} of {total} tests have not been checked.</span><span className="s">Pass or fail is only known when Sherlock runs inside your project (a read-only server does not check).</span></>
          : <><span className="h">{last ? `Session ${ordered.length}: every test passes.` : 'Every test passes.'}</span><span className="s">Nothing to debug right now.</span></>}</div><div className="acts">{run}</div></div>
    )
  }
  const head = last ? `Session ${ordered.length}: ${last.failed} of ${last.runs} tests broke` : `${broke} of ${total} tests broke`
  const now = last ? pct(last) : Math.round(((total - broke - ref) / total) * 100)
  const was = prev ? pct(prev) : null
  const sub = `${now ?? 0}% passing${was !== null && now !== null ? `, ${now === was ? 'same as' : now < was ? 'down from' : 'up from'} ${was}% in session ${ordered.length - 1}` : ''}`
  return (
    <div className="banner pstrip">
      <div className="lead"><Icon name="focus" size="sm" /></div>
      <div className="txt">
        <span className="h">{head}{ref ? ` · ${ref} new test${ref === 1 ? '' : 's'} not checked yet` : ''}</span>
        <span className="s">{st?.error ? <span style={{ color: 'var(--cause)' }}>A diagnosis stopped with an error ({st.error}). Anything it saved is listed; if a test still says "not found yet", open it and press Find the cause.</span> : st ? (find.busy ? `Finding causes: ${st.done} of ${st.total} done. ${jobProgress(st.job)}` : `Found causes for ${st.total} test${st.total === 1 ? '' : 's'}.`) : sub}</span>
      </div>
      <div className="acts">
        {run}
        {find.busy ? <span className="dim"><span className="spin" /> Finding causes…</span> : undiagnosed ? <button className="btn primary sm" onClick={onFind}><Icon name="flask" size="xs" />Find causes for {undiagnosed} test{undiagnosed === 1 ? '' : 's'}</button> : null}
      </div>
    </div>
  )
}
