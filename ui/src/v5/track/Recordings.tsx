import { useEffect, useRef, useState } from 'react'
import { api, errorText, short, useJson, when, type PrunePlan, type RunRow, type SessionRow } from '../lib/api'
import { useTeam } from '../lib/team'
import { Icon } from '../shell/Icon'
import { Crumbs, Page } from '../shell/Shell'
import { Async, Dialog, Head, Teach } from './common'
import { inputLabel } from './util'
import { Result } from './Sessions'

// `Recordings.sessions` is typed loosely in lib/api; the contract pins it to session rows, and `cassette` to null before anything is recorded.
interface RecordingsView { cassette: { path: string; bytes: number } | null; sessions: SessionRow[] }

const size = (b: number) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`)

function ExportDialog({ onClose }: { onClose: () => void }) {
  const { team } = useTeam()
  const runs = useJson<RunRow[]>(`/api/runs/summary?limit=100${team ? `&assistant_id=${encodeURIComponent(team.assistant_id)}` : ''}`)
  const [pick, setPick] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const id = pick || runs.data?.[0]?.thread_id || ''
  const download = async () => {
    setBusy(true)
    setErr(null)
    try {
      const { body } = await api.runExport(id)
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([body], { type: 'application/json' }))
      a.download = `sherlock-run-${id}.json`
      a.click()
      URL.revokeObjectURL(a.href)
      onClose()
    } catch (e) {
      setErr(errorText(e))
      setBusy(false)
    }
  }
  return (
    <Dialog title="Export a run" onClose={onClose}>
      <p>Saves one run as a JSON file: its steps, the values each agent received and returned, and the diagnosis. It contains prompts and responses.</p>
      <label className="dlbl" htmlFor="exp-pick">Run</label>
      {runs.error ? <p className="err">{runs.error}</p> : (
        <select id="exp-pick" value={id} onChange={(e) => setPick(e.target.value)} disabled={runs.loading || !runs.data?.length}>
          {runs.loading ? <option>Loading runs…</option> : null}
          {runs.data?.map((r) => (
            <option key={r.thread_id} value={r.thread_id}>
              {when(r.created_at)} · {inputLabel(r.input, 40)}{r.outcome && r.outcome !== 'pass' ? ' · failed' : ''} ({short(r.thread_id)})
            </option>
          ))}
        </select>
      )}
      {err ? <p className="err" role="alert" style={{ marginTop: 10 }}>{err}</p> : null}
      <div className="dact">
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!id || busy} onClick={download}><Icon name="download" size="sm" />Download</button>
      </div>
    </Dialog>
  )
}

function PruneDialog({ onClose, onDone }: { onClose: () => void; onDone: (msg: string) => void }) {
  const [days, setDays] = useState(7)
  const [plan, setPlan] = useState<PrunePlan | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const seq = useRef(0)
  useEffect(() => {
    const mine = ++seq.current
    api.recordingsPrune({ older_than_days: days, dry_run: true }).then(
      (p) => mine === seq.current && (setPlan(p), setErr(null)),
      (e) => mine === seq.current && (setPlan(null), setErr(errorText(e))),
    )
  }, [days])
  const n = plan?.removed.runs.length ?? 0
  const confirm = async () => {
    setBusy(true)
    try {
      const done = await api.recordingsPrune({ older_than_days: days, dry_run: false, force: plan?.unprotected ? true : undefined })
      onDone(`Deleted ${done.removed.runs.length} runs, freed ${size(done.removed.bytes)}.`)
      onClose()
    } catch (e) {
      setErr(errorText(e))
      setBusy(false)
    }
  }
  return (
    <Dialog title="Delete old recordings" onClose={onClose}>
      <p>Delete every recording older than:</p>
      <div className="seg" role="group" aria-label="Older than">
        {[7, 30, 90].map((d) => (
          <button key={d} aria-pressed={d === days} data-autofocus={d === days || undefined} onClick={() => { setPlan(null); setDays(d) }}>{d} days</button>
        ))}
      </div>
      <div className="dsum" aria-live="polite">
        {err ? <span className="err">{err}</span> : !plan ? 'Checking what would go…' : n === 0 ? `Nothing is older than ${days} days. Nothing to delete.` : (
          <>
            <b>{n} run{n === 1 ? '' : 's'} will go</b> ({plan.removed.calls} recorded calls, {size(plan.removed.bytes)}).
            <ul>
              {plan.unprotected ? (
                <li className="err">{plan.unprotected.reason}. {plan.unprotected.runs.length} of the {n} would go.</li>
              ) : (
                <li>The passing runs your tests need are kept ({plan.kept.baseline_runs.length}), and so are runs with a diagnosis ({plan.kept.diagnosed_runs.length}).</li>
              )}
              <li>Your app's own runs are not touched.</li>
            </ul>
          </>
        )}
      </div>
      <p className="warn">This cannot be undone. There is no undo.</p>
      <div className="dact">
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn danger" disabled={!plan || n === 0 || busy} onClick={confirm}>{plan?.unprotected ? 'Delete anyway' : n ? `Delete ${n} run${n === 1 ? '' : 's'}` : 'Delete'}</button>
      </div>
    </Dialog>
  )
}

export function RecordingsScreen() {
  const { data, error, loading, reload } = useJson<RecordingsView>('/api/recordings')
  const [dialog, setDialog] = useState<'export' | 'prune' | null>(null)
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => {
    if (!note) return
    const t = setTimeout(() => setNote(null), 6000)
    return () => clearTimeout(t)
  }, [note])
  const sessions = data?.sessions ?? []
  const runs = sessions.reduce((a, s) => a + s.runs, 0)
  const oldest = sessions.at(-1)
  const newest = sessions[0]
  const buttons = (
    <>
      <button className="btn" onClick={() => setDialog('export')}><Icon name="download" size="sm" />Export a run</button>
      <button className="btn" onClick={() => setDialog('prune')}><Icon name="trash" size="sm" />Delete old recordings</button>
    </>
  )
  return (
    <Page crumb={<Crumbs items={[{ label: 'Recordings' }]} />}>
      <div className="page recordings">
        <Head title="Recordings" purpose="What Sherlock has stored." right={buttons} />
        <div className="page-b">
          <Async error={error} loading={loading}>
            {!data?.cassette && !sessions.length ? (
              <section className="card"><Teach title="Nothing stored yet">Recordings appear in <code className="mono">.sherlock/</code> in your project after the first <code className="mono">sherlock test</code>.</Teach></section>
            ) : (
              <>
                <div className="stats4">
                  <div><div className="l">Storage used</div><div className="v">{data!.cassette ? size(data!.cassette.bytes) : '–'}</div><div className="s" title={data!.cassette?.path}>on this machine</div></div>
                  <div><div className="l">Test runs</div><div className="v">{runs.toLocaleString()}</div><div className="s">in {sessions.length} session{sessions.length === 1 ? '' : 's'}</div></div>
                  <div><div className="l">Oldest</div><div className="v sm">{oldest ? when(oldest.started_at) : '–'}</div></div>
                  <div><div className="l">Newest</div><div className="v sm">{newest ? when(newest.started_at) : '–'}</div></div>
                </div>
                <div className="privacy">
                  <Icon name="lock" />
                  <div><b>Recordings stay on this machine, in <code className="mono">.sherlock/</code>.</b> They contain the prompts and responses of every agent, so treat them like your logs. API keys and auth headers are replaced with ••• before saving.</div>
                </div>
                <div className="card flush">
                  <table className="dt">
                    <colgroup><col style={{ width: 200 }} /><col /><col style={{ width: 90 }} /><col style={{ width: 230 }} /></colgroup>
                    <thead><tr><th>When</th><th>Command</th><th className="r">Runs</th><th>Result</th></tr></thead>
                    <tbody>
                      {sessions.map((s) => (
                        <tr key={s.id}>
                          <td className="mono">{when(s.started_at)}</td>
                          <td><code className="mono cmd">sherlock {s.command}</code></td>
                          <td className="r mono">{s.runs}</td>
                          <td><Result s={s} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Async>
        </div>
      </div>
      {note ? <div className="toast" role="status"><Icon name="check" size="sm" />{note}</div> : null}
      {dialog === 'export' ? <ExportDialog onClose={() => setDialog(null)} /> : null}
      {dialog === 'prune' ? <PruneDialog onClose={() => setDialog(null)} onDone={(m) => { setNote(m); reload() }} /> : null}
    </Page>
  )
}
