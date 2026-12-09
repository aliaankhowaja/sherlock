import { Fragment, type ReactNode } from 'react'
import { short, useJson, when, type Diagnosis, type Trial } from '../lib/api'
import { runPath } from '../lib/route'
import { Icon } from '../shell/Icon'
import { Crumbs, Page } from '../shell/Shell'
import { Async, CopyButton, Teach } from './common'
import { downloadJson } from './util'

const LABEL: Record<Trial['label'], string> = { fixes: 'Fixed the run', partly_helps: 'Partly helped', does_not_help: 'Did not help', cannot_say: "Can't say" }
const val = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v))

/** "A", "A and B together", "A or B": the cause, in the words the run screen uses. */
function headline(d: Diagnosis): { text: ReactNode; found: boolean } {
  const sets = d.summary.minimal_sets
  const b = (n: string) => <b key={n}>{n}</b>
  if (d.summary.status !== 'found' || !sets.length) return { text: "Can't tell which agent caused this.", found: false }
  if (sets.length === 1) {
    const s = sets[0]
    return { found: true, text: s.length === 1 ? <>{b(s[0])} caused this.</> : <>{s.map((n, i) => <Fragment key={n}>{i ? ' and ' : ''}{b(n)}</Fragment>)} together caused this.</> }
  }
  return { found: true, text: <>{sets.map((s, i) => <Fragment key={i}>{i ? ' or ' : ''}{s.map(b).reduce<ReactNode[]>((a, x, j) => (j ? [...a, ' + ', x] : [x]), [])}</Fragment>)} caused this.</> }
}

export function ReportScreen({ id }: { id: string }) {
  const { data: d, error, loading } = useJson<Diagnosis>(`/api/diagnoses/${encodeURIComponent(id)}`)
  const actions = (
    <>
      <CopyButton text={window.location.href} label="Copy link" />
      <button className="btn sm" onClick={() => downloadJson(`sherlock-report-${id}.json`, JSON.stringify(d, null, 2))}><Icon name="download" size="xs" />Download</button>
      <button className="btn sm" onClick={() => window.print()}><Icon name="printer" size="xs" />Print or save as PDF</button>
    </>
  )
  const missing = error !== null && /not found|no diagnosis|404/i.test(error)
  const h = d ? headline(d) : null
  const rules = d?.artifact.check?.results ?? []
  const failed = rules.filter((r) => !r.pass)
  const changed = (d?.nodes ?? []).filter((n) => n.status === 'culprit' || (d?.summary.minimal_sets.flat() ?? []).includes(n.node))
  const trials = d?.artifact.trials ?? []
  return (
    <Page crumb={<Crumbs items={[{ label: 'Run', to: runPath(id) }, { label: 'Report' }]} />} actions={d ? actions : null}>
      <div className="report report-doc">
        {missing ? (
          <Teach title="No diagnosis for this run">Sherlock has not diagnosed run <code className="mono">{short(id)}</code>, so there is nothing to report yet. Open the run and find the cause first.</Teach>
        ) : (
          <Async error={error} loading={loading}>
            {d && h ? (
              <>
                <div>
                  <div className="brand small" style={{ display: 'flex', alignItems: 'center', gap: 8 }}><img src="/logo.svg" alt="" width={22} height={22} />Sherlock report</div>
                  <h1>Why this run broke</h1>
                  <p className="lede">A read-only summary you can share · run <span className="mono">{short(d.summary.thread_id)}</span>{d.summary.graph_id ? ` of ${d.summary.graph_id}` : ''} · diagnosed {when(d.summary.created)}</p>
                </div>
                <div className={`banner ${h.found ? 'cause' : 'unknown'}`}>
                  <div className="lead"><Icon name={h.found ? 'focus' : 'help'} size="sm" /></div>
                  <div className="txt">
                    <span className="h">{h.text}</span>
                    <span className="s">
                      {h.found
                        ? `Proven by ${trials.length} experiment${trials.length === 1 ? '' : 's'}, all replayed offline from recorded calls.`
                        : d.summary.reason}
                    </span>
                  </div>
                </div>
                {rules.length ? (
                  <section className="card">
                    <h2>What the answer got wrong</h2>
                    {failed.length ? failed.map((r, i) => <div className="rule-fail" key={i}><Icon name="x" size="sm" /><span>{r.reason}</span></div>) : <p className="muted">Every rule passes on this run.</p>}
                    <p className="dim small" style={{ margin: '8px 0 0' }}>{rules.length - failed.length} of {rules.length} rules passed.</p>
                  </section>
                ) : null}
                {h.found && changed.length ? (
                  <section className="card">
                    <h2>What changed</h2>
                    {changed.map((n) => {
                      const restore = n.restore && typeof n.restore === 'object' ? Object.entries(n.restore as Record<string, unknown>) : []
                      return (
                        <div key={n.node} style={{ marginBottom: 8 }}>
                          <div className="mono" style={{ fontWeight: 600, marginBottom: 4 }}>{n.node}</div>
                          {restore.length ? restore.map(([k, v]) => <div className="chg" key={k}><span className="k">{k}</span><span>put back to <span className="mono">{val(v)}</span>, as in the passing run</span></div>) : <p className="muted small" style={{ margin: 0 }}>{n.reason}</p>}
                        </div>
                      )
                    })}
                  </section>
                ) : null}
                <section className="card">
                  <h2>Experiments that prove it</h2>
                  {trials.length ? trials.map((t) => (
                    <div className="trial" key={t.n}>
                      <span className="n">{t.n}</span>
                      <div>
                        <div>Put back <span className="mono">{t.restored.join(' + ') || 'nothing'}</span></div>
                        <div className="r">{t.reason}</div>
                      </div>
                      <span className={`res-${t.label}`}>{LABEL[t.label]}</span>
                    </div>
                  )) : <p className="muted">No experiments were needed or recorded.</p>}
                </section>
                <p className="dim small">A snapshot of the diagnosis written {when(d.summary.created)}. It does not change when new runs arrive.</p>
              </>
            ) : null}
          </Async>
        )}
      </div>
    </Page>
  )
}
