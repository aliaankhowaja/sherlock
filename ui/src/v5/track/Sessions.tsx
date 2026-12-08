import { useJson, when, type Change, type RunRow, type SessionDetail, type SessionRow } from '../lib/api'
import { shortSha } from '../lib/format'
import { runPath, sessionPath } from '../lib/route'
import { useTeam } from '../lib/team'
import { Icon, StatusIcon } from '../shell/Icon'
import { Link } from '../shell/Link'
import { Crumbs, Page } from '../shell/Shell'
import { Async, CopyButton, Head, Teach } from './common'
import { inputLabel, rowGo, took } from './util'

const teamQ = (id?: string) => (id ? `?assistant_id=${encodeURIComponent(id)}` : '')

export function SessionsScreen() {
  const { team } = useTeam()
  const { data, error, loading } = useJson<SessionRow[]>(`/api/sessions${teamQ(team?.assistant_id)}`)
  return (
    <Page crumb={<Crumbs items={[{ label: 'Sessions' }]} />}>
      <div className="page sessions">
        <Head title="Sessions" purpose={<>Each time you ran <code className="mono">sherlock test</code>.</>} />
        <div className="page-b">
          <Async error={error} loading={loading}>
            {!data?.length ? (
              <section className="card">
                <Teach title="No sessions yet" cta={<CopyButton text="sherlock test" label="Copy the command" />}>
                  Each time you run <code className="mono">sherlock test</code> (or <code className="mono">sherlock rec</code>), a session appears here, compared with the one before: what broke and what got fixed.
                </Teach>
              </section>
            ) : (
              <div className="card flush">
                <table className="dt">
                  <colgroup><col style={{ width: 200 }} /><col /><col style={{ width: 90 }} /><col style={{ width: 210 }} /><col style={{ width: 170 }} /><col style={{ width: 80 }} /><col style={{ width: 40 }} /></colgroup>
                  <thead><tr><th>When</th><th>Command</th><th>Commit</th><th>Result</th><th>Compared with previous</th><th className="r">Took</th><th /></tr></thead>
                  <tbody>
                    {data.map((s) => (
                      <tr key={s.id} {...rowGo(sessionPath(s.id))}>
                        <td><Link to={sessionPath(s.id)} className="mono">{when(s.started_at)}</Link></td>
                        <td><code className="mono cmd">sherlock {s.command}</code></td>
                        <td className="mono dim" title={s.git_sha ?? 'Not run inside a git checkout'}>{shortSha(s.git_sha)}</td>
                        <td><Result s={s} /></td>
                        <td><Delta broke={s.broke} fixed={s.fixed} /></td>
                        <td className="r mono dim">{took(s.started_at, s.finished_at)}</td>
                        <td className="r"><span className="open"><Icon name="arrow" size="xs" /></span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Async>
        </div>
      </div>
    </Page>
  )
}

export function Result({ s }: { s: Pick<SessionRow, 'runs' | 'passed' | 'failed'> }) {
  const un = s.runs - s.passed - s.failed
  return (
    <>
      <div className="sbar" title={`${s.passed} passed · ${s.failed} failed · ${un} not checked`}>
        <i className="p" style={{ flex: s.passed }} /><i className="f" style={{ flex: s.failed }} /><i className="r" style={{ flex: un }} />
      </div>
      <span className="small dim">{s.passed} passed · {s.failed} failed · {s.runs} runs</span>
    </>
  )
}

function Delta({ broke, fixed }: { broke: number; fixed: number }) {
  if (!broke && !fixed) return <span className="dim">No change</span>
  return (
    <>
      {broke ? <span className="bk">{broke} broke</span> : null}
      {broke && fixed ? ' · ' : null}
      {fixed ? <span className="fx">{fixed} fixed</span> : null}
    </>
  )
}

function ChangeList({ items, empty, icon }: { items: Change[]; empty: string; icon: 'fail' | 'pass' }) {
  if (!items.length) return <p className="dim small pad0">{empty}</p>
  return (
    <div className="rlist">
      {items.map((c) => (
        <Link key={c.thread_id} className="rl" to={runPath(c.thread_id)}>
          <StatusIcon s={icon} />
          <span className="nm">{inputLabel(c.input, 60)}</span>
          <span className="dim small">{c.graph_id}</span>
          <span className="open">Open <Icon name="arrow" size="xs" /></span>
        </Link>
      ))}
    </div>
  )
}

const outcomeText: Record<string, string> = { pass: 'Passed', fail: 'Failed', error: 'Error', no_output: 'No output' }

function RunsTable({ runs }: { runs: RunRow[] }) {
  return (
    <table className="dt">
      <colgroup><col style={{ width: 110 }} /><col /><col style={{ width: 80 }} /><col style={{ width: 40 }} /></colgroup>
      <thead><tr><th>Result</th><th>Test input and what failed</th><th className="r">Time</th><th /></tr></thead>
      <tbody>
        {runs.map((r) => (
          <tr key={r.thread_id} {...rowGo(runPath(r.thread_id))}>
            <td>
              <span className="tn">
                <StatusIcon s={r.outcome === 'pass' ? 'pass' : r.outcome ? 'fail' : 'unknown'} />
                <span>{r.outcome ? outcomeText[r.outcome] : 'Not checked'}</span>
              </span>
            </td>
            <td>
              <div className="tcol">
                <Link to={runPath(r.thread_id)}>{inputLabel(r.input, 90)}</Link>
                {r.failed[0] ? <span className="sub">{r.failed[0]}</span> : null}
              </div>
            </td>
            <td className="r mono dim">{when(r.created_at).slice(11, 16)}</td>
            <td className="r"><span className="open"><Icon name="arrow" size="xs" /></span></td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function SessionScreen({ id }: { id: string }) {
  const { team } = useTeam()
  const { data, error, loading } = useJson<SessionDetail>(`/api/sessions/${encodeURIComponent(id)}`)
  const list = useJson<SessionRow[]>(`/api/sessions${teamQ(team?.assistant_id)}`).data
  const i = list?.findIndex((s) => s.id === id) ?? -1
  const newer = i > 0 ? list![i - 1] : null // the list is newest first
  const older = list && i >= 0 && i < list.length - 1 ? list[i + 1] : null
  const s = data?.session
  const un = s ? s.runs - s.passed - s.failed : 0
  const nav = (to: SessionRow | null, label: string, icon: 'chevL' | 'chevR') =>
    to ? (
      <Link className="icon-btn" to={sessionPath(to.id)} aria-label={label} title={label}><Icon name={icon} size="sm" /></Link>
    ) : (
      <button className="icon-btn" disabled aria-label={label}><Icon name={icon} size="sm" /></button>
    )
  return (
    <Page crumb={<Crumbs items={[{ label: 'Sessions', to: '/sessions' }, { label: s ? when(s.started_at) : id }]} />}>
      <div className="page session">
        <Head
          title={s ? `Session of ${when(s.started_at)}` : 'Session'}
          purpose={s ? <><code className="mono">sherlock {s.command}</code> · {s.git_sha ? <>commit <code className="mono">{shortSha(s.git_sha)}</code> · </> : null}{took(s.started_at, s.finished_at)} · {s.runs} runs. What broke and what got fixed compared with the session before.</> : ''}
          right={<>{nav(older, 'Previous session', 'chevL')}{nav(newer, 'Next session', 'chevR')}</>}
        />
        <div className="page-b">
          <Async error={error} loading={loading}>
            {data && s ? (
              <>
                <div className="stats3">
                  <div><div className="l">Broke</div><div className={`v ${s.broke ? 'bad' : ''}`}>{s.broke}</div></div>
                  <div><div className="l">Fixed</div><div className={`v ${s.fixed ? 'good' : ''}`}>{s.fixed}</div></div>
                  <div><div className="l">Runs</div><div className="v">{s.runs}</div></div>
                  <div className="muted small note">{s.passed} passed · {s.failed} failed · {un} not checked</div>
                </div>
                <div className="grid2">
                  <section className="card"><div className="card-h"><h2>Broke in this session</h2></div><ChangeList items={data.broke} icon="fail" empty="Nothing broke in this session." /></section>
                  <section className="card"><div className="card-h"><h2>Fixed in this session</h2></div><ChangeList items={data.fixed} icon="pass" empty="Nothing got fixed in this session." /></section>
                </div>
                <section className="card flush">
                  <div className="card-h"><h2>Runs in this session</h2></div>
                  {data.runs.length ? <RunsTable runs={data.runs} /> : <p className="dim small pad0" style={{ padding: '0 16px 16px' }}>No runs fall inside this session's time window.</p>}
                </section>
              </>
            ) : null}
          </Async>
        </div>
      </div>
    </Page>
  )
}
