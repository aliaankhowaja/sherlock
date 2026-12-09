import { Inspector, Section } from '../inspector/Inspector'
import { Icon } from '../shell/Icon'
import { WhatItIs } from '../pipeline/AgentPanel'
import { alignSteps, outOf } from '../lib/diff'
import { fmtMs, humanize } from '../lib/format'
import { value, type RunStep } from '../lib/model'
import type { CallsStep, CallsView, Diagnosis, TrialRow } from '../lib/api'
import type { NodeKind } from '../lib/kinds'
import { deltas, type Delta } from './status'

const SETUP_FLAGS: [keyof NonNullable<CallsStep['diff']>, string][] = [
  ['prompt_changed', 'Prompt'], ['model_changed', 'Model'], ['settings_changed', 'Model settings'], ['headers_changed', 'Headers'], ['tools_changed', 'Tools'], ['code_changed', 'Code'], ['git_changed', 'Git commit'],
]
const RESULT = {
  fixes: ['ok', 'answer fixed'], does_not_help: ['bad', 'still wrong'], partly_helps: ['na', 'partly helps'], cannot_say: ['na', "can't replay"],
} as const
/** "GET http://host/v2.4/fees?x=1" -> "GET host/v2.4/fees". */
const endpoint = (name: string) => name.replace(/https?:\/\//, '').replace(/\?.*$/, '')
const show = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? v.toLocaleString('en-US') : value(v, 40, false))

function DeltaRow({ d }: { d: Delta }) {
  return <div className="dr"><span className="k mono">{d.path}</span><span className="v mono"><span className="old">{d.old === undefined ? 'absent' : show(d.old)}</span><span className="arr">→</span><span className="new">{d.now === undefined ? 'absent' : show(d.now)}</span></span></div>
}

function Rows({ title, rows }: { title: string; rows: Delta[] }) {
  if (!rows.length) return null
  return (
    <>
      <div className="dim" style={{ fontSize: 11.5, margin: '8px 0 2px', fontFamily: 'var(--f-mono)' }}>{title}</div>
      {rows.slice(0, 8).map((d) => <DeltaRow key={d.path} d={d} />)}
      {rows.length > 8 ? <div className="dim" style={{ fontSize: 12 }}>and {rows.length - 8} more. Open details to see them all.</div> : null}
    </>
  )
}

/** The inspector of a clicked agent on the run screen: what changed, what changed in its setup, and its experiments. */
export function RunInspector(p: {
  node: string
  kind?: NodeKind
  steps: RunStep[] | null
  goodSteps: RunStep[] | null
  calls: CallsView | null
  goodCalls: CallsView | null
  diagnosis: Diagnosis | null
  trials: TrialRow[] | null
  culprit: boolean
  hasGood: boolean
  onClose: () => void
  onOpen: () => void
}) {
  const { node } = p
  const idx = p.steps?.findIndex((s) => s.node === node) ?? -1
  const step = idx >= 0 ? p.steps![idx] : null
  const pair = p.steps && p.goodSteps ? alignSteps(p.steps, p.goodSteps).find((x) => x.node === node && x.failed) : undefined
  const out = pair?.good && pair.failed ? deltas(outOf(pair.failed), outOf(pair.good)) : []
  const inp = pair?.good && pair.failed ? deltas(pair.failed.input, pair.good.input) : []

  const mine = p.calls?.steps.find((s) => s.node === node)
  const theirs = p.goodCalls?.steps.find((s) => s.node === node)
  const ctx = (p.diagnosis?.artifact.known_good_source as { context_diff?: Record<string, Record<string, unknown>> } | null | undefined)?.context_diff
  const settings = Object.entries(ctx?.[node] ?? {})
  const urlList = (mine?.calls ?? []).flatMap((c, i) => {
    const was = theirs?.calls[i]
    return was && !c.llm && endpoint(was.name) !== endpoint(c.name) ? [{ was: endpoint(was.name), now: endpoint(c.name) }] : []
  })
  const urls = [...new Map(urlList.map((u) => [`${u.was}>${u.now}`, u])).values()]
  const flags = SETUP_FLAGS.filter(([k]) => mine?.diff?.[k] === true).map(([, l]) => l)
  const setupCount = settings.length + urls.length + flags.length

  const exps = p.trials ?? []
  const hit = (t: TrialRow) => t.restored.includes(node)
  const hits = exps.filter(hit).length

  const canvasKind = p.kind === 'llm' ? 'llm' : p.kind === 'tool' ? 'tool' : p.kind === 'code' ? 'deterministic' : undefined
  return (
    <Inspector
      title={humanize(node)}
      kind={canvasKind}
      tone={p.culprit ? 'cause' : undefined}
      onClose={p.onClose}
      onOpenDetails={p.onOpen}
      meta={<>
        {p.culprit ? <span className="chip cause">Caused it</span> : null}
        {idx >= 0 ? <span>Step {idx + 1} of {p.steps!.length}</span> : <span>Did not run</span>}
        {step?.duration_ms != null ? <><span>·</span><span className="mono">{fmtMs(step.duration_ms)}</span></> : null}
      </>}
    >
      <Section title="What changed" right={out.length + inp.length ? <span className="dim">{out.length + inp.length}</span> : undefined}>
        {!p.hasGood ? <div className="dim">There is no passing run of this test to compare with.</div>
          : !pair?.good ? <div className="dim">This agent did not run in the passing run.</div>
          : out.length + inp.length === 0 ? <div className="dim">It received and produced the same as in the passing run.</div>
          : <><Rows title="Output" rows={out} /><Rows title="Input" rows={inp} /></>}
      </Section>
      {p.hasGood ? (
        <Section title="What changed in its setup" right={setupCount ? <span className="chip changed">{setupCount} changed</span> : undefined}>
          {settings.map(([k, v]) => <div className="dr" key={k}><span className="k mono">{k}</span><span className="v mono"><span className="old">passing run: {show(v)}</span></span></div>)}
          {urls.map((u) => <DeltaRow key={u.now} d={{ path: 'endpoint', old: u.was, now: u.now }} />)}
          {flags.length ? <div className="dr long"><span className="v">{flags.map((f) => <span key={f} className="chip changed">{f} changed</span>)}</span></div> : null}
          {!setupCount ? <div className="dim">{mine ? 'Same code, prompt and endpoint as the passing run.' : 'Nothing was recorded for this agent.'}</div> : null}
        </Section>
      ) : null}
      {p.diagnosis ? (
        <Section title="Experiments" right={<span className="dim">{exps.length}</span>}>
          {exps.map((t) => {
            const [cls, label] = RESULT[t.label] ?? ['na', t.verdict]
            return (
              <div key={t.n} className={`exp ${hit(t) ? 'hit' : ''}`}>
                <span className="ix">#{t.n}</span>
                <span />
                <span>Put back {t.restored.map(humanize).join(' + ')}</span>
                <span className={`xres ${cls}`}><Icon name={cls === 'ok' ? 'focus' : cls === 'bad' ? 'x' : 'help'} size="xs" />{label}</span>
              </div>
            )
          })}
          <div className="dim" style={{ fontSize: 12, marginTop: 6 }}>{hits ? `Highlighted: ${hits} experiment${hits === 1 ? '' : 's'} that put back ${humanize(node)}.` : `No experiment put back ${humanize(node)}.`}</div>
        </Section>
      ) : null}
      <Section title="What it is" open={false}><WhatItIs node={node} kind={p.kind} calls={p.calls} /></Section>
    </Inspector>
  )
}

/** The inspector of the Answer node: the run's final answer (the last step's output) and how it differs from the passing run. */
export function AnswerInspector(p: { steps: RunStep[] | null; goodSteps: RunStep[] | null; outputKey: string | null; failed: boolean | null; onClose: () => void }) {
  const last = p.steps?.at(-1)
  const goodLast = p.goodSteps?.at(-1)
  const mine = last ? outOf(last) : null
  const key = mine && (p.outputKey && p.outputKey in mine ? p.outputKey : Object.keys(mine).length === 1 ? Object.keys(mine)[0] : null) // the one value that is the answer
  const answer = mine && key ? mine[key] : mine
  const out = mine && goodLast ? deltas(mine, outOf(goodLast)) : []
  return (
    <Inspector title="Answer" onClose={p.onClose} meta={<span>{p.failed === null ? 'Not checked' : p.failed ? 'Wrong answer' : 'Right answer'}</span>}>
      <Section title="Final answer">
        {answer == null ? <div className="dim">This run produced no answer.</div> : <pre className="mono" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{typeof answer === 'string' ? answer : JSON.stringify(answer, null, 2)}</pre>}
      </Section>
      {goodLast ? <Section title="What changed">{out.length ? <Rows title="Output" rows={out} /> : <div className="dim">The same as in the passing run.</div>}</Section> : null}
    </Inspector>
  )
}
