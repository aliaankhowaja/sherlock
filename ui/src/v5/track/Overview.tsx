import { short, useJson, when, type Overview } from '../lib/api'
import { ago } from '../lib/format'
import { agentPath, runPath, sessionPath } from '../lib/route'
import { useTeam } from '../lib/team'
import { Icon, StatusIcon } from '../shell/Icon'
import { Link } from '../shell/Link'
import { Crumbs, Page } from '../shell/Shell'
import { Async, CauseChip, CopyButton, Head, Teach } from './common'
import { day } from './util'

type Point = Overview['pass_rate'][number]

function RateChart({ pts }: { pts: (Point & { rate: number })[] }) {
  const W = 640, H = 128, pl = 34, pr = 14, pt = 10, pb = 22, n = pts.length
  const lo = Math.min(0.8, Math.floor(Math.min(...pts.map((p) => p.rate)) * 20) / 20)
  const x = (i: number) => (n === 1 ? (pl + W - pr) / 2 : pl + (i * (W - pl - pr)) / (n - 1))
  const y = (v: number) => pt + (1 - (v - lo) / (1 - lo)) * (H - pt - pb)
  const xy = pts.map((p, i) => [x(i), y(p.rate)] as const)
  const line = xy.map(([a, b], i) => `${i ? 'L' : 'M'}${a.toFixed(1)},${b.toFixed(1)}`).join('')
  const ticks = [1, (1 + lo) / 2, lo]
  const labels = [...new Set([0, Math.floor(n / 2), n - 1])]
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Pass rate over the last ${n} session${n === 1 ? '' : 's'}, from ${Math.round(pts[0].rate * 100)}% to ${Math.round(pts[n - 1].rate * 100)}%`}>
      <defs>
        <linearGradient id="ar" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="var(--accent)" stopOpacity=".16" />
          <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {ticks.map((v) => (
        <g key={v}>
          <line x1={pl} x2={W - pr} y1={y(v)} y2={y(v)} className="gl" />
          <text x={pl - 6} y={y(v) + 3.5} textAnchor="end" className="ax">{Math.round(v * 100)}%</text>
        </g>
      ))}
      {labels.map((i) => (
        <text key={i} x={x(i)} y={H - 5} textAnchor={i === 0 && n > 1 ? 'start' : i === n - 1 && n > 1 ? 'end' : 'middle'} className="ax">{day(pts[i].started_at)}</text>
      ))}
      {n > 1 ? <path d={`${line}L${x(n - 1)},${H - pb}L${pl},${H - pb}Z`} fill="url(#ar)" /> : null}
      <path d={line} className="ln" />
      {xy.map(([a, b], i) => (
        <Link key={pts[i].session_id} to={sessionPath(pts[i].session_id)} aria-label={`Open the session of ${when(pts[i].started_at)}`}>
          <circle cx={a} cy={b} r={i === n - 1 ? 4 : 3} className={`pt ${i === n - 1 ? 'last' : ''}`}>
            <title>{`${when(pts[i].started_at)}: ${Math.round(pts[i].rate * 100)}% passed`}</title>
          </circle>
        </Link>
      ))}
    </svg>
  )
}

const CMD = 'sherlock test'

export function OverviewScreen() {
  const { team } = useTeam()
  const { data, error, loading } = useJson<Overview>(`/api/overview${team ? `?assistant_id=${encodeURIComponent(team.assistant_id)}` : ''}`)
  const checked = (data?.pass_rate ?? []).filter((p): p is Point & { rate: number } => p.pass_rate !== null).map((p) => ({ ...p, rate: p.pass_rate! }))
  const last = checked.at(-1)
  const prev = checked.at(-2)
  const rate = last ? Math.round(last.rate * 100) : 0
  const prevRate = prev ? Math.round(prev.rate * 100) : null
  const maxBlame = Math.max(1, ...(data?.top_blamed ?? []).map((b) => b.times_blamed))
  const empty = (
    <Teach title="No sessions yet" cta={<CopyButton text={CMD} label="Copy the command" />}>
      Run <code className="mono">{CMD}</code> in your project. Each run of your tests becomes a session, and this page shows how healthy the pipeline is across them.
    </Teach>
  )
  return (
    <Page crumb={<Crumbs items={[{ label: 'Overview' }]} />}>
      <div className="page overview">
        <Head title="Overview" purpose="How healthy is this pipeline?" right={data?.pass_rate.length ? <span className="dim small">Last session {ago(data.pass_rate.at(-1)!.started_at)}</span> : null} />
        <div className="page-b">
          <Async error={error} loading={loading}>
            {!data?.pass_rate.length ? (
              <section className="card">{empty}</section>
            ) : (
              <>
                <section className="card g1">
                  {last ? (
                    <div className="rate">
                      <div className="rate-l">
                        <div className="big">{rate}%</div>
                        <div>of tests passed in the latest session</div>
                        <div className="dim small">
                          {last.passed} of {last.passed + last.failed}
                          {prevRate !== null ? ` · ${rate === prevRate ? 'same as' : rate < prevRate ? 'down from' : 'up from'} ${prevRate}% before` : ''}
                        </div>
                      </div>
                      <div className="chart-wrap"><RateChart pts={checked} /></div>
                    </div>
                  ) : (
                    <p className="rate-empty">
                      {data.pass_rate.length} session{data.pass_rate.length === 1 ? '' : 's'} recorded, but none has pass or fail results yet. Results need a check file (see Rules) and the app server running.
                    </p>
                  )}
                </section>
                <div className="grid2">
                  <section className="card">
                    <div className="card-h"><h2>Agents that caused the most failures</h2></div>
                    {data.top_blamed.length ? (
                      <>
                        <div className="rank">
                          {data.top_blamed.map((b, i) => (
                            <Link key={b.node} className="rk" to={agentPath(b.node)}>
                              <span className="n mono">{i + 1}</span>
                              <Icon name="bot" size="sm" />
                              <span className="nm">{b.node}</span>
                              <span className="bar"><i style={{ width: `${(b.times_blamed / maxBlame) * 100}%` }} /></span>
                              <span className="c mono">{b.times_blamed}</span>
                            </Link>
                          ))}
                        </div>
                        <p className="foot dim small">Counted over every diagnosis Sherlock has made for this team.</p>
                      </>
                    ) : (
                      <Teach title="No agent has caused a failure yet">When a test breaks and Sherlock finds the cause, the agent is counted here.</Teach>
                    )}
                  </section>
                  <section className="card">
                    <div className="card-h"><h2>Recent diagnoses</h2></div>
                    {data.recent_diagnoses.length ? (
                      <div className="rlist">
                        {data.recent_diagnoses.map((d) => (
                          <Link key={d.thread_id} className="rl" to={runPath(d.thread_id)}>
                            <StatusIcon s={d.status === 'found' ? 'fail' : 'unknown'} />
                            <span className="nm mono">{short(d.thread_id)}</span>
                            <span className="cz"><CauseChip sets={d.minimal_sets} status={d.status} /></span>
                            <span className="dim small when">{day(d.created)}</span>
                          </Link>
                        ))}
                      </div>
                    ) : (
                      <Teach title="Nothing diagnosed yet">Open a failed run and ask Sherlock to find the cause. It shows up here.</Teach>
                    )}
                  </section>
                </div>
              </>
            )}
            <Link className="link seeit" to="/">See it on the pipeline <Icon name="arrow" size="xs" /></Link>
          </Async>
        </div>
      </div>
    </Page>
  )
}
