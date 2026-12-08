import { useEffect, useState } from 'react'
import { Canvas } from '../graph/Canvas'
import { Crumbs, Page } from '../shell/Shell'
import { Icon, StatusIcon } from '../shell/Icon'
import { Link } from '../shell/Link'
import { Workspace } from '../shell/Workspace'
import { canvasKind, kindsFromCalls } from '../lib/kinds'
import { fmtMs } from '../lib/format'
import { reportPath } from '../lib/route'
import { short } from '../lib/api'
import { explain } from '../pipeline/explain'
import { Problem } from '../pipeline/Problem'
import { useFindCauses } from '../pipeline/tests'
import '../pipeline/pipeline.css'
import AgentDetails from './details/AgentDetails'
import Dock from './dock/Dock'
import Replay, { type ReplayFrame } from './replay/Replay'
import { RunBanner } from './Banner'
import { AnswerInspector, RunInspector } from './RunInspector'
import { canvasState, type Mode } from './status'
import { useRun } from './useRun'
import './run.css'

/** `/runs/:id`: one run on the canvas, with the diagnosis, what changed, and the replay. */
export function RunScreen({ id }: { id: string }) {
  const r = useRun(id)
  const [mode, setMode] = useState<Mode>('this')
  const [sel, setSel] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [replay, setReplay] = useState(false)
  const [dock, setDock] = useState(false)
  const [startTrial, setStartTrial] = useState<number | undefined>()
  const [replaySel, setReplaySel] = useState<string | null>(null)
  const [frame, setFrame] = useState<ReplayFrame | null>(null)
  const find = useFindCauses(r.reload)

  // Esc: replay first, then the inspector. The details drawer handles its own Esc.
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || open || (e.target as HTMLElement).closest('input, textarea')) return
      if (replay) {
        setReplay(false)
        setFrame(null)
        setReplaySel(null)
      }
      else setSel(null)
    }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [open, replay])

  const name = r.test?.name ?? short(id)
  const crumb = (
    <Crumbs items={[{ label: 'Pipeline', to: '/' }, {
      label: <>{name}<span className="runid">run {short(id)}{r.good ? ` · passing ${short(r.good)}` : ''}</span></>,
      icon: r.row ? <StatusIcon s={r.row.outcome === 'pass' ? 'pass' : r.verdict?.kind === 'canttell' ? 'unknown' : r.row.outcome === null ? 'ref' : 'fail'} /> : undefined,
    }]} />
  )
  const nodes = r.graph.data?.nodes ?? []
  const agents = nodes.filter((n) => n.role === 'node').map((n) => n.id)
  const end = nodes.find((n) => n.role === 'end')?.id ?? null
  const kinds = r.calls.data ? kindsFromCalls(r.calls.data) : {}
  const culprits = r.verdict && r.verdict.kind !== 'canttell' ? r.verdict.agents : []
  const failed = r.row ? r.row.outcome !== 'pass' && r.row.outcome !== null : null
  const cs = canvasState({ mode, steps: r.steps.data?.steps ?? null, good: r.goodSteps.data?.steps ?? null, culprits, agents, end, failed })
  const shown = frame
    ? { statusByNode: frame.statusByNode, chips: Object.fromEntries(frame.chips.map((c) => [c.node, { text: `${c.key} ${c.value}` }])) }
    : cs
  const hasGood = !!r.good
  const durations = Object.fromEntries((r.steps.data?.steps ?? []).map((s) => [s.node, s.duration_ms]))
  const canvasNodes = nodes.map((n) => (n.role === 'node' ? { ...n, kind: canvasKind(kinds, n.id), meta: kinds[n.id] ? undefined : '', duration: durations[n.id] != null ? fmtMs(durations[n.id]) : undefined } : n.role === 'end' ? { ...n, meta: frame?.statusByNode[n.id] === 'pass' ? 'right answer' : failed ? 'wrong answer' : undefined } : n))
  const dim = !frame && mode === 'diff' ? agents.filter((a) => !cs.changed.includes(a) && !culprits.includes(a)) : undefined

  const tags = Object.fromEntries((frame?.restored ?? []).map((n) => [n, 'Passing run']))
  const startReplay = (trial?: number) => {
    setStartTrial(trial)
    setOpen(null)
    setReplay(true)
  }
  const exitReplay = () => {
    setReplay(false)
    setFrame(null)
    setReplaySel(null)
  }
  const findCause = () => {
    if (r.good && r.row) void find.start([{ team: r.row.assistant_id, failed: id, good: r.good }])
  }
  const proof = () => {
    if (culprits[0]) setSel(culprits[0])
    else if (r.trials.data?.[0]?.restored[0]) setSel(r.trials.data[0].restored[0])
  }
  const inspector = (node: string) => node === end ? (
    <AnswerInspector steps={r.steps.data?.steps ?? null} goodSteps={r.goodSteps.data?.steps ?? null} outputKey={r.row?.output_key ?? null} failed={failed} onClose={() => setSel(null)} />
  ) : (
    <RunInspector
      node={node}
      kind={kinds[node]}
      steps={r.steps.data?.steps ?? null}
      goodSteps={r.goodSteps.data?.steps ?? null}
      calls={r.calls.data}
      goodCalls={r.goodCalls.data}
      diagnosis={r.diagnosis}
      trials={r.trials.data}
      culprit={culprits.includes(node)}
      hasGood={hasGood}
      onClose={() => setSel(null)}
      onOpen={() => setOpen(node)}
    />
  )
  const actions = (
    <>
      <div className="seg" role="group" aria-label="What the canvas shows">
        <button aria-pressed={mode === 'this'} onClick={() => setMode('this')}>This run</button>
        <button aria-pressed={mode === 'passing'} disabled={!hasGood} title={hasGood ? undefined : 'No passing run to compare with'} onClick={() => setMode('passing')}>Passing run</button>
        <button aria-pressed={mode === 'diff'} disabled={!hasGood} title={hasGood ? undefined : 'No passing run to compare with'} onClick={() => setMode('diff')}>Diff{cs.changed.length ? ` ${cs.changed.length}` : ''}</button>
      </div>
      <Link to={reportPath(id)} className="btn ghost sm"><Icon name="file" size="xs" />Share report</Link>
    </>
  )

  const fatal = r.steps.error ?? r.tests.error ?? r.diagError
  if (fatal && !r.steps.data) {
    return <Page crumb={crumb}><Problem {...explain(fatal, "Couldn't load this run")} onRetry={() => { r.reload(); r.steps.reload() }} /></Page>
  }
  return (
    <Page crumb={crumb} actions={actions}>
      <div className="run-body">
        <div className="run-main">
          <Workspace inspector={sel ? inspector(sel) : undefined}>
            {r.graph.error ? <Problem {...explain(r.graph.error, "Couldn't load the agent graph")} onRetry={r.graph.reload} /> : (
              <Canvas nodes={canvasNodes} edges={r.graph.data?.edges ?? []} statusByNode={shown.statusByNode} chips={shown.chips} selected={replay ? replaySel : sel} onSelect={(n) => !replay && setSel(n)} onOpen={(n) => !replay && agents.includes(n) && setOpen(n)} dim={dim} tags={tags}>
                {replay ? null : (
                  <RunBanner
                    loading={r.loading && !r.diagnosis}
                    outcome={r.row?.outcome ?? null}
                    failedWhy={r.row?.failed[0]}
                    hasGood={hasGood}
                    verdict={r.verdict}
                    experiments={r.trials.data?.length ?? 0}
                    find={find}
                    onFind={findCause}
                    onProof={proof}
                    onReplay={() => startReplay()}
                    onShowChanged={() => setMode('diff')}
                  />
                )}
              </Canvas>
            )}
            {replay ? <Replay runId={id} startTrial={startTrial} onFrame={setFrame} onInspect={setReplaySel} onExit={exitReplay} /> : null}
          </Workspace>
        </div>
        <button className="dock-bar" aria-expanded={dock} onClick={() => setDock(!dock)}>
          <Icon name="timeline" size="xs" />Timeline, experiments, compare and raw events<Icon name="chev" size="xs" className="chev" />
        </button>
        {dock ? <Dock runId={id} goodRunId={r.good} onSelectNode={setSel} selected={sel} onReplay={startReplay} /> : null}
      </div>
      {open ? <AgentDetails runId={id} goodRunId={r.good} node={open} mode={mode} onMode={setMode} onNav={setOpen} onClose={() => setOpen(null)} onReplay={startReplay} /> : null}
    </Page>
  )
}
