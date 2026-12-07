import type { ReactNode } from 'react'
import { Icon } from '../shell/Icon'
import { humanize } from '../lib/format'
import { jobProgress, type useFindCauses } from '../pipeline/tests'
import type { Verdict } from './status'

type Finder = ReturnType<typeof useFindCauses>

const names = (agents: string[], join: string) => agents.map(humanize).join(join)

function Shell({ cls, icon, head, sub, acts }: { cls: string; icon: ReactNode; head: ReactNode; sub: ReactNode; acts?: ReactNode }) {
  return (
    <div className={`banner ${cls}`}>
      <div className="lead">{icon}</div>
      <div className="txt"><span className="h">{head}</span><span className="s">{sub}</span></div>
      {acts ? <div className="acts">{acts}</div> : null}
    </div>
  )
}

/** The top of the run: what the diagnosis says, or what to do to get one. */
export function RunBanner(p: {
  loading: boolean
  outcome: 'pass' | 'fail' | 'error' | 'no_output' | null
  failedWhy: string | undefined
  hasGood: boolean
  verdict: Verdict | null
  experiments: number
  find: Finder
  onFind: () => void
  onProof: () => void
  onReplay: () => void
  onShowChanged: () => void
}) {
  const { verdict: v, find } = p
  if (p.loading) return <div className="banner"><div className="sk" style={{ width: 24, height: 24, borderRadius: 6 }} /><div className="sk" style={{ height: 13, width: '44%' }} /></div>
  const proof = <button className="proof" onClick={p.onProof}>{p.experiments === 1 ? '1 experiment' : `${p.experiments} experiments`}</button>
  const replay = <button className="btn" onClick={p.onReplay}><Icon name="replay" size="sm" />Replay how we found it</button>
  if (v) {
    if (v.kind === 'canttell') {
      return (
        <Shell cls="unknown" icon={<Icon name="help" size="sm" />} head="Can't tell which agent caused this."
          sub={<>{v.reason}{v.together ? ` Putting back ${names(v.together, ' and ')} together fixes it.` : ''}{p.experiments ? <> See the {proof}.</> : null}</>}
          acts={replay} />
      )
    }
    const who = <b>{names(v.agents, v.kind === 'both' ? ' and ' : v.kind === 'either' ? ' or ' : ', ')}</b>
    const head = v.kind === 'both' ? <>{who} together caused this.</> : <>{who} caused this.</>
    const out = v.by === 'output'
    const one = out ? 'what it returned in the passing run' : 'its settings'
    const many = out ? 'what each returned in the passing run' : 'their settings'
    const sub = v.kind === 'one' ? `Putting back ${one} fixes the answer.` : v.kind === 'both' ? `Only putting back ${many} fixes the answer.` : `Putting back ${out ? 'what either returned in the passing run' : "either one's settings"} fixes the answer.`
    return (
      <Shell cls="cause in" icon={<Icon name="focus" size="sm" />} head={head}
        sub={<>{sub} Proven by {proof}.</>}
        acts={<>{replay}<button className="btn ghost" onClick={p.onShowChanged}>Show what changed</button></>} />
    )
  }
  const st = find.state
  if (find.busy) return <Shell cls="run" icon={<span className="spin" />} head="Finding the cause…" sub={`Replaying this run offline. No live calls. ${jobProgress(st?.job ?? null)}.`} />
  if (p.outcome === 'pass') return <Shell cls="calm" icon={<Icon name="focus" size="sm" />} head="This test passes." sub="This run gave the expected answer." />
  if (p.outcome === null) return <Shell cls="ref" icon={<Icon name="help" size="sm" />} head="No check has run on this run." sub="Add a check (the Rules page) so Sherlock can tell right from wrong." />
  if (!p.hasGood) return <Shell cls="ref" icon={<Icon name="help" size="sm" />} head="No correct answer to compare with." sub="This test has never passed. Record a passing run of it, then come back." />
  return (
    <Shell cls="pre" icon={<Icon name="x" size="sm" />} head="Wrong answer."
      sub={<>{p.failedWhy ? <span className="mono bad">{p.failedWhy}</span> : 'The check did not pass.'}{st?.error ? <span className="bad"> The last try stopped with an error ({st.error}). Try again, or restart `sherlock serve`.</span> : null}</>}
      acts={<button className="btn primary" onClick={p.onFind}><Icon name="flask" size="sm" />Find the cause</button>} />
  )
}
