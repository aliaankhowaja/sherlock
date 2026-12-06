import { Code } from '../shell/Code'
import { Link } from '../shell/Link'
import { StatusIcon } from '../shell/Icon'
import { Inspector, Section } from '../inspector/Inspector'
import { fmtMs, humanize } from '../lib/format'
import { agentPath, runPath } from '../lib/route'
import { ago } from '../lib/format'
import type { AgentStat, CallsView } from '../lib/api'
import type { Kind } from '../lib/model'
import { type NodeKind } from '../lib/kinds'
import type { TestRow } from './tests'

const WHAT: Record<NodeKind, string> = { llm: 'LLM: asks a language model', tool: 'Tool: calls an outside service', code: 'Code: plain code, no model' }

const endpoint = (name: string) => name.replace(/\?.*$/, '')

/** What the agent is, from the latest run's recording: its kind, the model or endpoint it called, and its code. */
export function WhatItIs({ node, kind, calls }: { node: string; kind?: NodeKind; calls: CallsView | null }) {
  const steps = calls?.steps.filter((s) => s.node === node) ?? []
  const all = steps.flatMap((s) => s.calls)
  const llm = all.find((c) => c.llm)?.llm
  const urls = [...new Set(all.filter((c) => !c.llm).map((c) => endpoint(c.name)))]
  const code = calls?.nodes[node]?.code
  return (
    <>
      <div className="dim" style={{ fontSize: 12 }}>Kind</div>
      <div style={{ marginBottom: 10 }}>{kind ? WHAT[kind] : 'Not known yet. It shows after the first recorded run.'}</div>
      {llm?.model ? <dl className="kv"><dt>model</dt><dd>{llm.model}</dd></dl> : null}
      {urls.length ? <dl className="kv"><dt>{urls.length === 1 ? 'endpoint' : 'endpoints'}</dt><dd>{urls.slice(0, 3).map((u) => <div key={u}>{u}</div>)}</dd></dl> : null}
      {code?.source ? (
        <>
          <div className="dim" style={{ fontSize: 12, margin: '10px 0 4px' }}>Code{code.file ? ` · ${code.file.split('/').slice(-2).join('/')}${Array.isArray(code.lines) ? `:${code.lines[0]}` : ''}` : ''}</div>
          <div className="pp-src"><Code code={code.source} lang="python" className="code" /></div>
        </>
      ) : null}
    </>
  )
}

/** The inspector of the pipeline home: what the agent is, its record, and the tests it broke (each a link). */
export function AgentPanel({ node, kind, stat, calls, broke, onClose, onOpen }: {
  node: string
  kind?: NodeKind
  stat?: AgentStat
  calls: CallsView | null
  /** Tests this agent was blamed for, with the diagnosed run. */
  broke: { test: TestRow; thread: string }[]
  onClose: () => void
  onOpen: () => void
}) {
  const blamed = stat?.times_blamed ?? 0
  const canvasKind: Kind | undefined = kind === 'llm' ? 'llm' : kind === 'tool' ? 'tool' : kind === 'code' ? 'deterministic' : undefined
  return (
    <Inspector
      title={humanize(node)}
      kind={canvasKind}
      onClose={onClose}
      onOpenDetails={onOpen}
      meta={<>
        {blamed ? <span className="chip cause">Caused {blamed} failure{blamed === 1 ? '' : 's'}</span> : <span className="chip">Never blamed</span>}
        {stat?.avg_duration_ms != null ? <span className="mono">avg {fmtMs(stat.avg_duration_ms)}</span> : null}
        {stat?.flaky ? <span className="chip changed" title="It gave different answers to the same input">Flaky</span> : null}
      </>}
    >
      <Section title="What it is"><WhatItIs node={node} kind={kind} calls={calls} /></Section>
      <Section title="Its record" right={blamed ? <span className="dim">{blamed}</span> : undefined}>
        {stat ? (
          <>
            <div className="pp-rec">
              <div><div className="big" style={blamed ? { color: 'var(--cause)' } : undefined}>{blamed}</div><div className="pp-rec lab">caused failures</div></div>
              <div><div className="big">{stat.avg_duration_ms != null ? fmtMs(stat.avg_duration_ms) : '–'}</div><div className="pp-rec lab">average duration</div></div>
            </div>
            <div className="pp-lastb"><div className="dim" style={{ fontSize: 12 }}>Last blamed</div>{stat.last_blamed_at ? ago(stat.last_blamed_at) : 'Never'} · seen in {stat.runs_seen} runs</div>
          </>
        ) : <div className="dim">No record yet.</div>}
        {broke.length ? (
          <>
            <div className="dim" style={{ fontSize: 12, marginTop: 12 }}>Tests it broke · click to open that run</div>
            <div className="pp-tbrk">
              {broke.map(({ test: t, thread }) => (
                <Link key={thread} to={runPath(thread)}>
                  <StatusIcon s={t.group === 'pass' ? 'pass' : 'fail'} /><span className="nm">{t.name}</span><span className="dim">{t.group === 'pass' ? 'passes now' : 'still failing'}</span>
                </Link>
              ))}
            </div>
          </>
        ) : null}
        <div style={{ marginTop: 12 }}><Link to={agentPath(node)} className="proof">Open this agent's page</Link></div>
      </Section>
    </Inspector>
  )
}
