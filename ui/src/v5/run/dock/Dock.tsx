import { useState, type ReactNode } from 'react'
import { useJson } from '../../lib/api'
import type { Diagnosis, TrialRow } from '../../lib/api'
import { firstDifference, outOf } from '../../lib/diff'
import type { Pair } from '../../lib/diff'
import { fmtMs, humanize } from '../../lib/format'
import { hl } from '../../lib/hl'
import type { Data, RunStep } from '../../lib/model'
import { Icon } from '../../shell/Icon'
import { kindIcon } from '../../shell/icons'
import { enc, useRunPair } from '../details/data'
import { fmtV } from '../details/util'
import './dock.css'

/** Bottom dock of the run screen: Timeline, Experiments, Compare, Raw events. */
export interface DockProps {
  runId: string
  goodRunId?: string | null
  onSelectNode: (node: string) => void
  /** Optional: the agent selected on the canvas; Compare shows it. */
  selected?: string | null
  /** Optional: shows "Replay" on each experiment row; gets the experiment number. */
  onReplay?: (trial: number) => void
}

type Tab = 'timeline' | 'experiments' | 'compare' | 'raw'

const RES = {
  fixes: ['ok', 'check', 'answer fixed'],
  partly_helps: ['na', 'help', 'partly helps'],
  does_not_help: ['bad', 'x', 'still wrong'],
  cannot_say: ['na', 'help', "can't replay"],
} as const

const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN)

function jsonLines(obj: Data, mark: string[]): string {
  return JSON.stringify(obj, null, 2).split('\n').map((l) => {
    const h = hl(l, 'json')
    return mark.some((k) => l.includes(`"${k}"`)) ? `<span class="hl">${h}</span>` : h
  }).join('\n')
}

const compact = (d: Data | null | undefined, max = 40): Data => Object.fromEntries(Object.entries(d ?? {}).map(([k, v]) => {
  const s = fmtV(v)
  return [k, s.length > max ? `${s.slice(0, max - 1)}…` : v]
}))

export default function Dock({ runId, goodRunId, onSelectNode, selected, onReplay }: DockProps) {
  const good = goodRunId ?? null
  const [tab, setTab] = useState<Tab>('timeline')
  const [picked, setPicked] = useState<string | null>(null)
  const [cmp, setCmp] = useState<'agent' | 'first'>('agent')
  const { mine, pairs, loading } = useRunPair(runId, good)
  const diagnosis = useJson<Diagnosis>(`/api/diagnoses/${enc(runId)}`)
  const trials = useJson<TrialRow[]>(`/api/diagnoses/${enc(runId)}/trials`)

  const rows = pairs.filter((p) => p.failed)
  const steps = rows.map((p) => p.failed!)
  const trialRows = trials.data ?? []
  const events = steps.length ? rawEvents(steps) : []
  const pick = (node: string) => { setPicked(node); onSelectNode(node) }
  const tabs: [Tab, string, number | null, 'timeline' | 'flask' | 'compare' | 'terminal'][] = [
    ['timeline', 'Timeline', steps.length, 'timeline'],
    ['experiments', 'Experiments', trialRows.length, 'flask'],
    ['compare', 'Compare', null, 'compare'],
    ['raw', 'Raw events', events.length, 'terminal'],
  ]

  let body: ReactNode
  if (loading) body = <div className="empty-note pad">Loading…</div>
  else if (mine.error) body = <div className="empty-note pad">{mine.error}</div>
  else if (tab === 'timeline') body = <Timeline rows={rows} culprits={culprits(diagnosis.data)} hasGood={!!good} sel={picked ?? selected ?? null} onPick={pick} />
  else if (tab === 'experiments') body = <Experiments trials={trialRows} diagnosis={diagnosis.data} diffs={rows.filter((p) => p.differs).length} same={rows.filter((p) => !p.differs).length} onPick={pick} onReplay={onReplay} />
  else if (tab === 'compare') body = <Compare pairs={pairs} hasGood={!!good} cmp={cmp} onCmp={setCmp} sel={picked ?? selected ?? null} onPick={pick} />
  else body = <Raw events={events} />

  return (
    <div className="dock">
      <div className="ph dockbar">
        <div className="tabs" role="tablist">
          {tabs.map(([id, label, n, ic]) => (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
              <Icon name={ic} size="xs" />{label}{n !== null ? <> <span className="count">{n}</span></> : null}
            </button>
          ))}
        </div>
      </div>
      <div className="dock-body" id="dockBody" role="tabpanel">{body}</div>
    </div>
  )
}

const culprits = (d: Diagnosis | null) => new Set(d?.nodes.filter((n) => n.status === 'culprit').map((n) => n.node))

function Timeline({ rows, culprits, hasGood, sel, onPick }: { rows: Pair[]; culprits: Set<string>; hasGood: boolean; sel: string | null; onPick: (n: string) => void }) {
  if (!rows.length) return <div className="empty-note pad">This run has no steps.</div>
  const t0 = Math.min(...rows.map((p) => ms(p.failed!.started_at)).filter((x) => !Number.isNaN(x)))
  const start = (s: RunStep) => { const t = ms(s.started_at); return Number.isNaN(t) || !Number.isFinite(t0) ? null : t - t0 }
  const total = Math.max(1, ...rows.map((p) => (start(p.failed!) ?? 0) + (p.failed!.duration_ms ?? 0)))
  return (
    <table className="t">
      <colgroup><col style={{ width: 36 }} /><col style={{ width: 180 }} /><col style={{ width: 76 }} /><col style={{ width: 76 }} /><col style={{ width: 170 }} /><col /></colgroup>
      <thead><tr><th>#</th><th>Agent</th><th className="r">Start</th><th className="r">Duration</th><th>Status</th><th>0 s <span style={{ float: 'right' }}>{fmtMs(total)}</span></th></tr></thead>
      <tbody>
        {rows.map((p, i) => {
          const s = p.failed!, at = start(s)
          const cause = culprits.has(p.node)
          const changed = hasGood && p.differs
          const status = cause ? <span className="chip cause">Caused it</span>
            : !hasGood ? <span className="dim">–</span>
            : !p.good ? <span className="chip changed">Not in passing run</span>
            : changed ? <span className="chip changed">Output differs</span>
            : <span className="dim">same</span>
          return (
            <tr key={`${p.node}.${p.occurrence}`} className={`clk ${sel === p.node ? 'on' : ''}`} tabIndex={0} onClick={() => onPick(p.node)} onKeyDown={(e) => e.key === 'Enter' && onPick(p.node)}>
              <td className="mono dim">{i + 1}</td>
              <td><Icon name={kindIcon(s.kind)} size="xs" /> {humanize(p.node)}</td>
              <td className="r num">{at === null ? '' : `+${(at / 1000).toFixed(2)} s`}</td>
              <td className="r num">{fmtMs(s.duration_ms)}</td>
              <td>{status}</td>
              <td><div className="wf"><i className={cause ? 'cause' : changed ? 'changed' : (s.kind ?? '')} style={{ left: `${((at ?? 0) / total) * 100}%`, width: `${Math.max(0.5, ((s.duration_ms ?? 0) / total) * 100)}%` }} /></div></td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function Experiments({ trials, diagnosis, diffs, same, onPick, onReplay }: { trials: TrialRow[]; diagnosis: Diagnosis | null; diffs: number; same: number; onPick: (n: string) => void; onReplay?: (n: number) => void }) {
  if (!trials.length) return <div className="empty-teach"><div><b>No experiments yet.</b> <span className="muted">Find the cause replays this run offline, putting agents back the way they ran in the passing run, until the answer is right.</span></div></div>
  const extra = new Map((diagnosis?.artifact.trials ?? []).map((t) => [t.n, t]))
  return (
    <>
      <div className="exp note"><span className="ix" /><Icon name="compare" size="sm" /><span>{diffs} agent{diffs === 1 ? '' : 's'} behaved differently from the passing run, {same} behaved the same.</span></div>
      {trials.map((t) => {
        const [tone, ic, text] = RES[t.label] ?? RES.cannot_say
        const e = extra.get(t.n)
        const go = () => t.restored[0] && onPick(t.restored[0])
        return (
          <div key={t.n} className={`exp ${t.label === 'fixes' ? 'win' : ''}`} tabIndex={0} onClick={go} onKeyDown={(ev) => ev.key === 'Enter' && go()}>
            <span className="ix">#{t.n}</span>
            <Icon name="swap" size="sm" />
            <span className="etxt" title={e?.reason}>
              Put back {t.restored.map((id, k) => <span key={id}>{k ? ' + ' : ''}<b>{humanize(id)}</b></span>)} from the passing run <span className="dim">→</span> <span className={`xres ${tone}`}><Icon name={ic} size="xs" />{text}</span>
              {e?.reason ? <span className="dim"> · {e.reason}</span> : null}
            </span>
            {onReplay ? <button className="proof" onClick={(ev) => { ev.stopPropagation(); onReplay(t.n) }}>Replay</button> : <span />}
            <span className="tm">{e?.elapsed_s !== undefined ? `${e.elapsed_s.toFixed(1)} s` : ''}</span>
          </div>
        )
      })}
    </>
  )
}

function Compare({ pairs, hasGood, cmp, onCmp, sel, onPick }: { pairs: Pair[]; hasGood: boolean; cmp: 'agent' | 'first'; onCmp: (c: 'agent' | 'first') => void; sel: string | null; onPick: (n: string) => void }) {
  if (!hasGood) return <div className="empty-note pad">No passing run to compare with. Pick a passing run of the same test first.</div>
  const fd = firstDifference(pairs)
  const node = cmp === 'first' ? fd?.node : (sel ?? fd?.node)
  const pair = pairs.find((p) => p.node === node && p.failed)
  const col = (title: ReactNode, side: RunStep | undefined, other: RunStep | undefined) => {
    const out = (s?: RunStep) => (s ? outOf(s) : {})
    const keys = (a: Data, b: Data) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]))
    return (
      <div>
        <h4>{title}</h4>
        {side ? (
          <>
            <div className="lbl dim">Output</div>
            <pre className="json" dangerouslySetInnerHTML={{ __html: jsonLines(out(side), keys(out(side), out(other))) }} />
            <div className="lbl dim">Input</div>
            <pre className="json" dangerouslySetInnerHTML={{ __html: jsonLines(side.input, keys(side.input, other?.input ?? {})) }} />
          </>
        ) : <div className="dim">The passing run never ran this agent.</div>}
      </div>
    )
  }
  return (
    <>
      <div className="cmp-bar">
        <div className="seg sm">
          <button aria-pressed={cmp === 'agent'} onClick={() => onCmp('agent')}>Selected agent</button>
          <button aria-pressed={cmp === 'first'} onClick={() => onCmp('first')}>First difference</button>
        </div>
        {fd ? (
          <>
            <span className="muted">First difference: <b style={{ color: 'var(--text)' }}>{humanize(fd.node)}</b> · step {pairs.filter((p) => p.failed).findIndex((p) => p.node === fd.node) + 1}</span>
            <button className="btn sm" onClick={() => onPick(fd.node)}><Icon name="arrow" size="xs" />Jump to it</button>
          </>
        ) : <span className="muted">No differences from the passing run.</span>}
      </div>
      {pair ? (
        <div className="cmp">
          {col(<>Passing run · {humanize(pair.node)}</>, pair.good, pair.failed)}
          {col(<>This run · {humanize(pair.node)}</>, pair.failed, pair.good)}
        </div>
      ) : <div className="empty-note pad">Select an agent on the canvas to compare it with the passing run.</div>}
    </>
  )
}

interface Ev { ts: number | null; step: number | ''; type: string; agent: string; j: Data }

function rawEvents(steps: RunStep[]): Ev[] {
  const t0 = Math.min(...steps.map((s) => ms(s.started_at)).filter((x) => !Number.isNaN(x)))
  const at = (iso: string | null | undefined) => { const t = ms(iso); return Number.isNaN(t) || !Number.isFinite(t0) ? null : t - t0 }
  return steps.flatMap((s, i): Ev[] => [
    { ts: at(s.started_at), step: i + 1, type: 'agent.start', agent: humanize(s.node), j: { reads: Object.keys(s.input) } },
    ...s.log.map((l): Ev => ({ ts: at(s.started_at), step: i + 1, type: 'log', agent: humanize(s.node), j: { message: l } })),
    s.error
      ? { ts: at(s.finished_at), step: i + 1, type: 'agent.error', agent: humanize(s.node), j: { error: s.error } }
      : { ts: at(s.finished_at), step: i + 1, type: 'agent.end', agent: humanize(s.node), j: { wrote: compact(s.output), ms: s.duration_ms } },
  ])
}

function Raw({ events }: { events: Ev[] }) {
  if (!events.length) return <div className="empty-note pad">No events recorded.</div>
  return (
    <table className="t raw">
      <colgroup><col style={{ width: 84 }} /><col style={{ width: 44 }} /><col style={{ width: 96 }} /><col style={{ width: 150 }} /><col /></colgroup>
      <thead><tr><th>Time</th><th>Step</th><th>Event</th><th>Agent</th><th>Detail</th></tr></thead>
      <tbody>
        {events.map((e, i) => {
          const text = JSON.stringify(e.j)
          return (
            <tr key={i}>
              <td>{e.ts === null ? '' : `+${(e.ts / 1000).toFixed(3)} s`}</td>
              <td>{e.step}</td>
              <td className="ty">{e.type}</td>
              <td>{e.agent}</td>
              <td title={text} dangerouslySetInnerHTML={{ __html: hl(text, 'json') }} />
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
