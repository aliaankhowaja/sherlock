import { short, useJson, when, type AgentsStats, type DiagnosisList, type RunRow, type Summary } from '../lib/api'
import { fmtMs } from '../lib/format'
import { agentPath, runPath } from '../lib/route'
import { useTeam } from '../lib/team'
import { Icon, StatusIcon } from '../shell/Icon'
import { Link } from '../shell/Link'
import { Crumbs, Page } from '../shell/Shell'
import { Async, Head, Teach } from './common'
import { day, inputLabel, rowGo } from './util'

const teamQ = (id?: string) => (id ? `?assistant_id=${encodeURIComponent(id)}` : '')
const blamed = (d: Summary, node: string) => d.status === 'found' && d.minimal_sets.some((s) => s.includes(node))

export function AgentsScreen() {
  const { team } = useTeam()
  const { data, error, loading } = useJson<AgentsStats>(`/api/agents/stats${teamQ(team?.assistant_id)}`)
  return (
    <Page crumb={<Crumbs items={[{ label: 'Agents' }]} />}>
      <div className="page agents">
        <Head title="Agents" purpose="Each agent's track record." />
        <div className="page-b">
          <Async error={error} loading={loading}>
            {!data?.agents.length ? (
              <section className="card"><Teach title="No track record yet">When a test breaks, Sherlock finds the agent responsible and counts it here. Run <code className="mono">sherlock test</code> first.</Teach></section>
            ) : (
              <>
                <div className="card flush">
                  <table className="dt">
                    <colgroup><col /><col style={{ width: 130 }} /><col style={{ width: 110 }} /><col style={{ width: 130 }} /><col style={{ width: 150 }} /><col style={{ width: 40 }} /></colgroup>
                    <thead><tr><th>Agent</th><th className="r">Times blamed</th><th className="r">Runs seen</th><th className="r">Avg duration</th><th className="r">Last blamed</th><th /></tr></thead>
                    <tbody>
                      {data.agents.map((a) => (
                        <tr key={a.node} {...rowGo(agentPath(a.node))}>
                          <td>
                            <div className="tn">
                              <Icon name="bot" size="sm" />
                              <Link to={agentPath(a.node)} className="nm">{a.node}</Link>
                              {a.flaky ? <span className="chip changed" title="Gave different outputs for the same input in the sampled runs">flaky</span> : null}
                            </div>
                          </td>
                          <td className="r mono">{a.times_blamed ? <span className="bad" style={{ color: 'var(--cause)' }}>{a.times_blamed}</span> : <span className="dim">0</span>}</td>
                          <td className="r mono">{a.runs_seen}</td>
                          <td className="r mono">{a.avg_duration_ms === null ? <span className="dim">–</span> : fmtMs(a.avg_duration_ms)}</td>
                          <td className="r dim" title={when(a.last_blamed_at)}>{a.last_blamed_at ? day(a.last_blamed_at) : '–'}</td>
                          <td className="r"><span className="open"><Icon name="arrow" size="xs" /></span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="dim small pad0">Times blamed counts each diagnosis once. Runs seen, duration and flaky come from the newest {data.runs_sampled} runs.</p>
              </>
            )}
          </Async>
        </div>
      </div>
    </Page>
  )
}

export function AgentScreen({ node }: { node: string }) {
  const { team } = useTeam()
  const stats = useJson<AgentsStats>(`/api/agents/stats${teamQ(team?.assistant_id)}`)
  const diag = useJson<DiagnosisList>('/api/diagnoses')
  const runs = useJson<RunRow[]>(`/api/runs/summary?limit=200${team ? `&assistant_id=${encodeURIComponent(team.assistant_id)}` : ''}`).data
  const inputOf = (id: string) => { const r = runs?.find((x) => x.thread_id === id); return r ? inputLabel(r.input, 80) : `Run ${short(id)}` }
  const a = stats.data?.agents.find((x) => x.node === node)
  const broke = (diag.data?.diagnoses ?? []).filter((d) => blamed(d, node)).sort((x, y) => (y.created ?? '').localeCompare(x.created ?? ''))
  const first = broke[0]
  return (
    <Page crumb={<Crumbs items={[{ label: 'Agents', to: '/agents' }, { label: node }]} />}>
      <div className="page agent">
        <Head
          title={node}
          purpose="Its record across the diagnoses Sherlock has made."
          right={first ? <Link className="btn primary" to={runPath(first.thread_id)}><Icon name="arrow" size="sm" />Open its latest failure</Link> : null}
        />
        <div className="page-b">
          <Async error={stats.error ?? diag.error} loading={stats.loading || diag.loading}>
            {!a ? (
              <section className="card"><Teach title="No record for this agent">Sherlock has not seen an agent called <code className="mono">{node}</code> in this team's recent runs or diagnoses.</Teach></section>
            ) : (
              <>
                <div className="stats3">
                  <div><div className="l">Times blamed</div><div className={`v ${a.times_blamed ? 'bad' : ''}`}>{a.times_blamed}</div></div>
                  <div><div className="l">Avg duration</div><div className="v">{a.avg_duration_ms === null ? '–' : fmtMs(a.avg_duration_ms)}</div></div>
                  <div><div className="l">Runs seen</div><div className="v">{a.runs_seen}<span className="of"> of {stats.data!.runs_sampled}</span></div></div>
                  <div className="muted small note">{a.flaky ? 'Flaky: it gave different outputs for the same input.' : a.last_blamed_at ? `Last blamed ${when(a.last_blamed_at)}` : 'Never blamed.'}</div>
                </div>
                <section className="card">
                  <div className="card-h"><h2>Tests it broke</h2></div>
                  {broke.length ? (
                    <div className="rlist">
                      {broke.map((d) => (
                        <Link key={d.thread_id} className="rl" to={runPath(d.thread_id)}>
                          <StatusIcon s="fail" />
                          <span className="nm" title={d.reason}>{inputOf(d.thread_id)}</span>
                          <span className="dim small">{day(d.created)}</span>
                          <span className="open">Open <Icon name="arrow" size="xs" /></span>
                        </Link>
                      ))}
                    </div>
                  ) : (
                    <p className="dim small pad0">None. No diagnosis has named this agent.</p>
                  )}
                </section>
              </>
            )}
          </Async>
        </div>
      </div>
    </Page>
  )
}
