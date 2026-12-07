import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, errorText } from '../../lib/api'
import { Icon } from '../../shell/Icon'
import { real } from '../details/data'
import { buildFrames, type FullFrame } from './frames'
import { ReplayInspector } from './ReplayInspector'
import './replay.css'

/** What the canvas shows at one replay frame. */
export interface ReplayFrame {
  trial: number
  step: number
  total: number
  caption: string
  statusByNode: Record<string, 'cause' | 'changed' | 'pass' | 'notrun'>
  /** One per node, in order: the run screen draws them as the canvas `chips` (`was` and `tone` fit `Chip`). */
  chips: { node: string; key: string; value: string; was?: string; tone?: 'chg' | 'ok' }[]
  restored: string[]
}

/** "Replay how we found it": steps through the diagnosis experiments, agent by agent. */
export interface ReplayProps {
  runId: string
  onFrame: (frame: ReplayFrame | null) => void
  onExit: () => void
  /** Optional: replaces the default inspector (`ReplayInspector`) shown when an agent or value is clicked. */
  renderInspector?: (node: string, frame: ReplayFrame) => ReactNode
  /** Optional: start at the first frame of this experiment number. */
  startTrial?: number
  /** Optional: told which agent the replay inspector is open on (null when closed), so the canvas can mark it. */
  onInspect?: (node: string | null) => void
}

const SPEEDS = [0.5, 1, 2] as const

export default function Replay({ runId, onFrame, onExit, renderInspector, startTrial, onInspect }: ReplayProps) {
  const [data, setData] = useState<{ frames: FullFrame[] } | { error: string } | null>(null)
  const [i, setI] = useState(0)
  const [playing, setPlaying] = useState(true)
  const [speed, setSpeed] = useState<number>(1)
  const [insp, setInsp] = useState<string | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const live = useRef({ onFrame, onInspect, frame: null as FullFrame | null, insp: null as string | null, n: 0 })

  const frames = data && 'frames' in data ? data.frames : []
  const frame = frames[Math.min(i, frames.length - 1)] ?? null
  const running = playing && i < frames.length - 1

  useEffect(() => {
    live.current = { onFrame, onInspect, frame, insp, n: frames.length }
  })

  useEffect(() => {
    let off = false
    ;(async () => {
      const [rows, failed, dg, graph] = await Promise.all([api.diagnosisTrials(runId), api.runSteps(runId), api.diagnosis(runId).catch(() => null), api.diagnosisGraph(runId).catch(() => null)])
      const trials = await Promise.all(rows.map(async (row) => ({
        row,
        reason: dg?.artifact.trials?.find((t) => t.n === row.n)?.reason,
        steps: row.fork_thread ? await api.runSteps(row.fork_thread).then((s) => real(s.steps)).catch(() => null) : null,
      })))
      const built = buildFrames(trials, real(failed.steps), graph?.nodes.find((n) => n.role === 'end')?.id ?? null)
      if (off) return
      setData({ frames: built })
      setI(Math.max(0, built.findIndex((f) => f.trial === startTrial)))
    })().catch((e) => !off && setData({ error: errorText(e) }))
    return () => { off = true }
  }, [runId, startTrial])

  useEffect(() => live.current.onFrame(frame), [frame])
  useEffect(() => () => live.current.onFrame(null), [])
  useEffect(() => live.current.onInspect?.(insp), [insp])

  useEffect(() => {
    if (!running) return
    const t = setTimeout(() => setI((x) => x + 1), 2000 / speed)
    return () => clearTimeout(t)
  }, [running, i, speed])

  const open = (id: string, el: Element | null) => {
    opener.current = el as HTMLElement | null
    setPlaying(false)
    setInsp(id)
  }
  const close = () => {
    setInsp(null)
    opener.current?.focus?.({ preventScroll: true })
  }
  useEffect(() => { if (insp) panel.current?.focus({ preventScroll: true }) }, [insp])

  // The canvas belongs to the run screen: mark its stage as replaying, make values clickable, and catch clicks / Enter
  // on agents and values in the capture phase so the run screen's own select/open handlers stay out of the way.
  useEffect(() => {
    const host = root.current?.parentElement
    const stage = host?.querySelector('.stage')
    if (!host || !stage) return
    stage.classList.add('replaying')
    const mark = () => stage.querySelectorAll('.ocard').forEach((c, k) => {
      const node = live.current.frame?.chips[k]?.node
      if (!node) return
      c.setAttribute('data-card', node)
      c.setAttribute('tabindex', '0')
      c.setAttribute('role', 'button')
      c.setAttribute('aria-label', `${node}: show its input and output`)
    })
    mark()
    const mo = new MutationObserver(mark)
    mo.observe(stage, { childList: true, subtree: true })
    const pick = (t: EventTarget | null): { id: string; el: Element } | null => {
      if (!(t instanceof Element) || !host.contains(t) || t.closest('.player, .replay-insp')) return null
      const f = live.current.frame
      const n = t.closest('g.n[data-id]')
      const c = n ? null : t.closest('.ocard')
      const id = n ? n.getAttribute('data-id') : c ? f?.chips[[...c.parentElement!.children].indexOf(c)]?.node : null
      const el = n ?? c
      return id && el && f && (f.failed[id] || f.fork.some((s) => s.node === id)) ? { id, el } : null
    }
    const stop = (e: Event) => { e.stopPropagation(); e.preventDefault() }
    const onClick = (e: MouseEvent) => { const p = pick(e.target); if (p) { stop(e); open(p.id, p.el) } }
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as Element | null)?.closest?.('input, textarea, select')) return
      if (e.key === 'Enter') { const p = pick(e.target); if (p) { stop(e); open(p.id, p.el) } }
      else if (e.key === 'Escape' && live.current.insp) { stop(e); close() }
      else if (e.key === 'ArrowLeft' && !(e.target as Element | null)?.closest?.('.replay-insp')) setI((x) => Math.max(0, x - 1))
      else if (e.key === 'ArrowRight' && !(e.target as Element | null)?.closest?.('.replay-insp')) setI((x) => Math.min(live.current.n - 1, x + 1))
    }
    document.addEventListener('click', onClick, true)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('keydown', onKey, true)
      mo.disconnect()
      stage.classList.remove('replaying', 'reveal')
    }
  }, [])

  const final = !!frame && frame.step === frame.total && frame.label === 'fixes'
  useEffect(() => {
    root.current?.parentElement?.querySelector('.stage')?.classList.toggle('reveal', final)
  }, [final])

  const n = frames.length
  const caption = data === null ? 'Loading the experiments…' : 'error' in data ? `Could not load the experiments: ${data.error}` : !n ? 'This run has no recorded experiments yet.' : frame!.caption
  return (
    <>
      <div className="player" ref={root} role="region" aria-label="Replay how we found it">
        <div className={`cap ${final ? 'final' : data && 'error' in data ? 'err' : ''}`} aria-live="polite">{caption}</div>
        <div className="pctl">
          <button className="icon-btn" disabled={i === 0} aria-label="Previous step" title="Previous  ←" onClick={() => setI(i - 1)}><Icon name="chevL" size="sm" /></button>
          <button className="icon-btn play" disabled={!n} aria-label={running ? 'Pause' : 'Play'} title={running ? 'Pause' : 'Play'} onClick={() => { if (i >= n - 1) setI(0); setPlaying(!running) }}><Icon name={running ? 'pause' : 'play'} size="sm" /></button>
          <button className="icon-btn" disabled={i >= n - 1} aria-label="Next step" title="Next  →" onClick={() => setI(i + 1)}><Icon name="chevR" size="sm" /></button>
          <div className="beats" aria-label={n ? `Step ${i + 1} of ${n}` : 'No steps'}>
            {frames.map((f, j) => (
              <button key={j} className={`bd ${j === i ? 'on' : j < i ? 'past' : ''} ${f.trial !== frames[j - 1]?.trial ? 'gap' : ''}`} aria-label={`Experiment ${f.trial}, step ${f.step} of ${f.total}`} onClick={() => setI(j)} />
            ))}
          </div>
          {n ? <span className="pos mono">{i + 1}/{n}</span> : null}
          <div className="seg sm speed" role="group" aria-label="Speed">
            {SPEEDS.map((x) => <button key={x} aria-pressed={speed === x} onClick={() => setSpeed(x)}>{x}×</button>)}
          </div>
          <button className="btn ghost sm" onClick={onExit}>Exit replay</button>
        </div>
      </div>
      {insp && frame ? (
        <aside className="replay-insp" ref={panel} tabIndex={-1} aria-label={`${insp} at experiment ${frame.trial}, step ${frame.step} of ${frame.total}`}>
          {renderInspector ? renderInspector(insp, frame) : <ReplayInspector node={insp} frame={frame} onClose={close} />}
        </aside>
      ) : null}
    </>
  )
}
