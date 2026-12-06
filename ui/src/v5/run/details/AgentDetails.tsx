import type { ReactNode } from 'react'
import { useJson } from '../../lib/api'
import type { CallRecord, CallsStep, CallsView, Diagnosis, NodeSetup, TrialRow } from '../../lib/api'
import { deepEqual, outOf } from '../../lib/diff'
import { fmtMs, humanize } from '../../lib/format'
import type { Data, RunStep } from '../../lib/model'
import { Drawer } from '../../inspector/Drawer'
import { Icon } from '../../shell/Icon'
import { callsFor, enc, useRunPair } from './data'
import { CodeBlock, CodeDiff, DiffRow, Field, KvRows, Su, Val } from './parts'
import { diffPaths, firstLine, type View } from './util'

/** Full agent details (Input / Agent / Output) for one node of one run. */
export interface AgentDetailsProps {
  runId: string
  goodRunId?: string | null
  node: string
  mode: 'this' | 'passing' | 'diff'
  onMode: (mode: 'this' | 'passing' | 'diff') => void
  onNav: (node: string) => void
  onClose: () => void
  /** Shows "Replay it" on the experiment note; gets the experiment number. Optional, added by the details wave. */
  onReplay?: (trial: number) => void
}

type Flags = NonNullable<CallsStep['diff']>
const tail2 = (p: string) => p.split('/').slice(-2).join('/')

function Missing({ children }: { children: ReactNode }) {
  return <p className="dim small">{children}</p>
}

function CodeSection({ mine, passing, view, changed }: { mine?: NodeSetup; passing?: NodeSetup; view: View; changed?: boolean | null }) {
  const c = mine?.code, g = passing?.code
  const shown = view === 'passing' ? g : c
  if (!shown?.source) {
    return <Field k="Code"><Missing>{view === 'passing' ? 'No code snapshot in the passing run.' : "No code snapshot: this agent isn't a plain function."}</Missing></Field>
  }
  const differs = !!c?.source_hash && !!g?.source_hash && c.source_hash !== g.source_hash
  const isChanged = changed ?? (g ? differs : null)
  const sha = (view === 'passing' ? passing : mine)?.git_sha
  const lines = Array.isArray(shown.lines) ? shown.lines.join('-') : (shown.lines ?? '')
  const meta = `${tail2(shown.file)}:${lines} · ${sha ? `commit ${sha.slice(0, 7)}${(view === 'passing' ? passing : mine)?.git_dirty ? '+dirty' : ''}` : 'no commit recorded'}`
  return (
    <Su label="Code" meta={meta} changed={isChanged} open={view !== 'diff' || !!isChanged}>
      {view === 'diff' && isChanged && g?.source && c?.source ? <CodeDiff passing={g.source} mine={c.source} line={firstLine(c.lines)} /> : <CodeBlock src={shown.source} line={firstLine(shown.lines)} />}
    </Su>
  )
}

const asText = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2))

function LlmBlock({ call, gcall, view, flags }: { call: CallRecord; gcall?: CallRecord; view: View; flags?: Flags }) {
  const l = call.llm!, g = gcall?.llm ?? null
  const shown = view === 'passing' ? g : l
  if (!shown) return <Missing>The passing run made no matching model call.</Missing>
  const settings = (x: typeof l | null): Data | null => (x ? { model: x.model, ...x.settings } : null)
  const tools = (shown as { tools?: unknown[] }).tools ?? []
  const msgs = shown.messages as { role?: string; content?: unknown }[]
  const tok = shown.tokens as { prompt?: number | null; completion?: number | null; total?: number | null } | null
  const tokText = tok && (tok.prompt != null || tok.completion != null || tok.total != null) ? `${tok.prompt ?? '?'} in · ${tok.completion ?? '?'} out` : 'tokens not recorded'
  const text = (mine: unknown, other: unknown) =>
    view === 'diff' && g && asText(mine) !== asText(other) ? <DiffRow c={{ path: '', old: other, new: mine }} /> : <div className="prose">{asText(view === 'passing' ? other : mine)}</div>
  return (
    <>
      <Su label="Model & settings" meta={l.model ?? ''} changed={flags ? !!(flags.model_changed || flags.settings_changed) : null} open={view !== 'diff' || !!(flags?.model_changed || flags?.settings_changed)}>
        <KvRows mine={settings(l)} passing={settings(g)} mode={view} />
      </Su>
      <Su label="Prompt" meta={`${msgs.length} message${msgs.length === 1 ? '' : 's'}`} changed={flags ? !!flags.prompt_changed : null} open>
        {msgs.map((m, i) => (
          <Field key={i} k={`${m.role ?? 'message'}`}>
            {text((l.messages[i] as { content?: unknown } | undefined)?.content, (g?.messages[i] as { content?: unknown } | undefined)?.content)}
          </Field>
        ))}
      </Su>
      <Field k="Tools it can call">{tools.length ? tools.map((t, i) => <span key={i} className="chip mono">{typeof t === 'string' ? t : ((t as { name?: string }).name ?? JSON.stringify(t))}</span>) : <span className="dim">None</span>}</Field>
      <Field k="Reply">{text(l.reply, g?.reply)}</Field>
      <Field k="Call"><span className="mono dim">{tokText} · {fmtMs(view === 'passing' ? gcall?.duration_ms : call.duration_ms)}</span></Field>
    </>
  )
}

/** `GET http://host/path?a=1` -> its parts. */
function parse(c: CallRecord) {
  const m = /^(\S+)\s+(.*)$/.exec(c.name)
  const method = m?.[1] ?? c.kind
  const raw = m?.[2] ?? c.name
  try {
    const u = new URL(raw)
    return { method, host: u.host, path: u.pathname, req: { path: u.pathname, ...Object.fromEntries(u.searchParams) } as Data }
  } catch {
    return { method, host: '', path: raw, req: {} as Data }
  }
}

function HttpBlock({ call, gcall, view, flags, i, n }: { call: CallRecord; gcall?: CallRecord; view: View; flags?: Flags; i: number; n: number }) {
  const a = parse(call), b = gcall ? parse(gcall) : null
  const shown = view === 'passing' ? gcall : call
  if (!shown) return <Missing>The passing run made no matching call.</Missing>
  const p = view === 'passing' ? b! : a
  const reqChanged = !!b && diffPaths(b.req, a.req, '').length > 0
  return (
    <Su label={n > 1 ? `Call ${i + 1} of ${n}` : 'Call'} meta={`${p.method} ${p.host}${p.path}`} changed={b ? reqChanged || !!flags?.headers_changed : null} open={i === 0 || (view === 'diff' && reqChanged)}>
      <Field k="Endpoint"><span className="mono">{p.method} {p.host}{p.path}</span></Field>
      <Field k="Request"><KvRows mine={a.req} passing={b?.req ?? null} mode={view} /></Field>
      {view === 'diff' && b && reqChanged ? <div className="note-new" style={{ marginBottom: 12 }}><Icon name="warn" size="xs" />This run asked for something the passing run never asked for.</div> : null}
      <Field k="Key headers">{Object.keys(shown.headers ?? {}).length ? <KvRows mine={call.headers} passing={gcall?.headers ?? null} mode={view} /> : <span className="dim">None recorded</span>}</Field>
      <Field k="Result"><span className="mono dim">{shown.status ?? '?'}{shown.ok ? '' : ' (failed)'} · {fmtMs(shown.duration_ms)}</span></Field>
    </Su>
  )
}

const RES = { fixes: ['ok', 'check', 'answer fixed'], partly_helps: ['na', 'help', 'partly helps'], does_not_help: ['bad', 'x', 'still wrong'], cannot_say: ['na', 'help', "can't replay"] } as const

export default function AgentDetails({ runId, goodRunId, node, mode, onMode, onNav, onClose, onReplay }: AgentDetailsProps) {
  const good = goodRunId ?? null
  const { mine, pairs, loading } = useRunPair(runId, good)
  const calls = useJson<CallsView>(`/api/runs/${enc(runId)}/calls${good ? `?against=${enc(good)}` : ''}`)
  const goodCalls = useJson<CallsView>(good ? `/api/runs/${enc(good)}/calls` : null)
  const diagnosis = useJson<Diagnosis>(`/api/diagnoses/${enc(runId)}`)
  const trials = useJson<TrialRow[]>(`/api/diagnoses/${enc(runId)}/trials`)

  const order = pairs.filter((p) => p.failed).map((p) => p.node).filter((n, i, a) => a.indexOf(n) === i)
  const at = order.indexOf(node)
  const nav = { onPrev: at > 0 ? () => onNav(order[at - 1]) : undefined, onNext: at >= 0 && at < order.length - 1 ? () => onNav(order[at + 1]) : undefined }
  const pair = pairs.find((p) => p.node === node && p.failed)
  const step: RunStep | undefined = pair?.failed
  const gstep: RunStep | undefined = pair?.good
  const view: View = good ? mode : 'this'
  const title = humanize(node)

  const frame = (body: ReactNode) => (
    <Drawer title={title} onClose={onClose} {...nav} input={body} agent={null} output={null} />
  )
  if (loading) return frame(<div className="dim">Loading…</div>)
  if (mine.error) return frame(<div className="empty-teach">{mine.error}</div>)
  if (!step) return frame(<div className="empty-teach">This run has no step for {title}.</div>)

  // chip
  const verdict = diagnosis.data?.nodes.find((x) => x.node === node)
  const chip = !good ? null
    : verdict?.status === 'culprit' ? <span className="chip cause">Caused it</span>
    : pair!.outputKeys.length ? <span className="chip changed">Output differs from passing run</span>
    : pair!.inputKeys.length ? <span className="chip changed">Input differs from passing run</span>
    : !gstep ? <span className="chip">Not in passing run</span>
    : <span className="chip">Same as passing run</span>

  // experiment note
  const tr = trials.data?.filter((t) => t.restored.includes(node)) ?? []
  const t = tr.find((x) => x.restored.length === 1) ?? tr[0]
  const res = t ? RES[t.label] ?? RES.cannot_say : null
  const names = t ? t.restored.map(humanize).join(' and ') : ''
  const banner = t && res ? (
    <div className={`exb ${res[0]}`}>
      <Icon name="swap" size="sm" />
      <span>In experiment #{t.n} we put back {names} as {t.restored.length > 1 ? 'they' : 'it'} ran in the passing run.</span>
      <span className={`xres ${res[0]}`}><Icon name={res[1]} size="xs" />{res[2]}</span>
      {onReplay ? <button className="proof" onClick={() => onReplay(t.n)}>Replay it</button> : null}
    </div>
  ) : null

  // INPUT
  const from: Record<string, string> = {}
  for (const f of step.input_from) for (const k of f.keys) from[k] = f.node
  const input = view === 'passing' && !gstep ? <Missing>The passing run never ran this agent.</Missing> : <KvRows mine={step.input} passing={gstep?.input ?? null} mode={view} changed={pair!.inputKeys} from={from} />

  // OUTPUT
  const out = outOf(step)
  const output = view === 'passing' && !gstep ? <Missing>The passing run never ran this agent.</Missing>
    : !Object.keys(out).length && !gstep ? <Missing>Nothing written.</Missing>
    : <KvRows mine={out} passing={gstep ? outOf(gstep) : null} mode={view} changed={pair!.outputKeys} />

  // AGENT
  const cs = callsFor(calls.data, step)
  const gcs = callsFor(goodCalls.data, gstep)
  const setup = cs?.setup ?? calls.data?.nodes[node]
  const gsetup = gcs?.setup ?? goodCalls.data?.nodes[node]
  const flags = cs?.diff
  const llm = (cs?.calls ?? []).filter((c) => c.llm), gllm = (gcs?.calls ?? []).filter((c) => c.llm)
  const http = (cs?.calls ?? []).filter((c) => !c.llm), ghttp = (gcs?.calls ?? []).filter((c) => !c.llm)
  // The settings Sherlock put back for this agent (known-good context), against the ones this run used.
  const restore = verdict?.restore && typeof verdict.restore === 'object' && !Array.isArray(verdict.restore) ? (verdict.restore as Data) : null
  const ctx = (diagnosis.data?.artifact as { context?: Data } | undefined)?.context
  const runSettings = restore && ctx ? (
    <Su label="Run settings" meta="runtime.context" changed={Object.keys(restore).some((k) => !deepEqual(ctx[k], restore[k]))}>
      <KvRows mine={Object.fromEntries(Object.keys(restore).map((k) => [k, ctx[k]]))} passing={restore} mode={view} />
    </Su>
  ) : null
  const agent = calls.error ? (
    <>
      {runSettings}
      <Missing>No recording for this run: {calls.error}. Code, prompt and call details come from the recording.</Missing>
    </>
  ) : calls.loading ? (
    <div className="dim">Loading…</div>
  ) : (
    <>
      {runSettings}
      {llm.map((c, i) => <LlmBlock key={`l${i}`} call={c} gcall={gllm[i]} view={view} flags={flags} />)}
      {http.map((c, i) => <HttpBlock key={`h${i}`} call={c} gcall={ghttp[i]} view={view} flags={flags} i={i} n={http.length} />)}
      {tool(cs)}
      <CodeSection mine={setup} passing={gsetup} view={view} changed={flags?.code_changed ?? calls.data?.node_diff?.[node]?.code_changed} />
      {!llm.length && !http.length ? <Missing>This agent made no model or API calls in this run.</Missing> : null}
    </>
  )
  const sub = llm.length ? 'The LLM call it made' : http.length ? 'The call it made' : 'The function that ran'

  return (
    <Drawer
      title={title}
      kind={step.kind}
      chip={chip}
      banner={banner}
      controls={good ? (
        <div className="seg" role="group" aria-label="Show">
          {([['this', 'This run'], ['passing', 'Passing run'], ['diff', 'Diff']] as const).map(([m, label]) => (
            <button key={m} aria-pressed={view === m} onClick={() => onMode(m)}>{label}</button>
          ))}
        </div>
      ) : null}
      input={input}
      agent={agent}
      agentSub={sub}
      output={output}
      onClose={onClose}
      {...nav}
    />
  )
}

/** A recorded tool call that is not an HTTP request (`tool: {name, args}`). */
function tool(cs?: CallsStep) {
  return cs?.calls.filter((c) => c.tool).map((c, i) => (
    <Field key={`t${i}`} k={`Tool ${c.tool!.name}`}><Val v={c.tool!.args} /></Field>
  ))
}
