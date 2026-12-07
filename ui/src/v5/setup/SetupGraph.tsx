import type { KeyboardEvent } from 'react'
import { iconPaths, type SIconName } from './icons'
import { KIND_LABEL, type AgentKind } from './logic'

// The small read-only drawing of the user's agents (look and layout from the prototype's setup.js). Names only: an
// agent's kind is shown once step 3 has recorded its calls (`kinds`).
const NW = 156, NH = 44, XP = 178, TOP = 62, YP = 68, PER = 4
interface Box { x: number; y: number; w: number; h: number }

/** [start, ...agents, end]; agents snake through rows of four. */
function boxes(n: number): Box[] {
  const col = (i: number) => (Math.floor(i / PER) % 2 ? PER - 1 - (i % PER) : i % PER)
  const b: Box[] = [{ x: (NW - 112) / 2, y: (NH - 34) / 2, w: 112, h: 34 }]
  for (let i = 0; i < n; i++) b.push({ x: col(i) * XP, y: TOP + Math.floor(i / PER) * YP, w: NW, h: NH })
  const lr = Math.floor((n - 1) / PER), lc = col(n - 1), nc = lc + (lr % 2 ? -1 : 1), wrap = nc < 0 || nc >= PER
  b.push({ x: (wrap ? lc : nc) * XP, y: TOP + (lr + (wrap ? 1 : 0)) * YP, w: NW, h: NH })
  return b
}

function path(A: Box, B: Box): string {
  const cy = (b: Box) => b.y + b.h / 2
  if (Math.abs(cy(A) - cy(B)) < 2) {
    const r = B.x > A.x
    const p0 = [r ? A.x + A.w : A.x, cy(A)], p3 = [r ? B.x : B.x + B.w, cy(B)]
    if (Math.abs(B.x - A.x) > XP * 1.5) return `M${A.x + A.w / 2},${A.y} C${A.x + A.w / 2},${A.y - 40} ${B.x + B.w / 2},${B.y - 40} ${B.x + B.w / 2},${B.y}` // not neighbours: arc over
    const d = (p3[0] - p0[0]) / 2
    return `M${p0} C${p0[0] + d},${p0[1]} ${p3[0] - d},${p3[1]} ${p3}`
  }
  const down = B.y > A.y
  const p0 = [A.x + A.w / 2, down ? A.y + A.h : A.y], p3 = [B.x + B.w / 2, down ? B.y : B.y + B.h]
  const d = Math.max(18, Math.abs(p3[1] - p0[1]) / 2) * (down ? 1 : -1)
  return `M${p0} C${p0[0]},${p0[1] + d} ${p3[0]},${p3[1] - d} ${p3}`
}

export interface GraphProps {
  agents: { id: string; name: string }[]
  edges: { source: string; target: string }[]
  /** No agents known (the app is not running): draw this many dashed placeholders. */
  ghost?: number
  /** Agents that finished for the test on screen (`__start__` / `__end__` count too). */
  fin?: string[]
  cur?: string | null
  curBad?: boolean
  /** Every test ran: all agents turn green and the kinds fade in. */
  allOk?: boolean
  kinds?: Record<string, AgentKind> | null
  selected?: string | null
  onPick?: (id: string) => void
  tag?: string | null
  paused?: boolean
  label: string
}

export function SetupGraph({ agents, edges, ghost = 0, fin = [], cur = null, curBad, allOk, kinds, selected, onPick, tag, paused, label }: GraphProps) {
  const skeleton = agents.length === 0
  const list = skeleton ? Array.from({ length: ghost }, (_, i) => ({ id: `g${i}`, name: '' })) : agents
  const n = list.length
  const b = boxes(n)
  const W = Math.max(...b.map((x) => x.x + x.w)), H = Math.max(...b.map((x) => x.y + x.h))
  const at = (id: string) => (id === '__start__' ? b[0] : id === '__end__' ? b[n + 1] : b[list.findIndex((a) => a.id === id) + 1])
  const es = skeleton ? Array.from({ length: n + 1 }, (_, i) => ({ source: i ? `g${i - 1}` : '__start__', target: i < n ? `g${i}` : '__end__' })) : edges
  const done = (id: string) => fin.includes(id)
  const edgeCls = (e: { source: string; target: string }) =>
    allOk ? 'ok' : done(e.source) && done(e.target) ? 'done' : done(e.source) && cur === e.target ? (curBad ? 'done' : 'flow') : ''
  const nodeCls = (id: string) => (allOk ? 'ok' : done(id) ? 'done' : cur === id ? (curBad ? 'bad' : 'cur') : '')
  const key = (id: string) => (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onPick?.(id)
    }
  }
  const tagBox = cur && tag ? at(cur) : null
  const icon = (k: SIconName, x: number, y: number) => (
    <svg x={x} y={y} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" dangerouslySetInnerHTML={{ __html: iconPaths(k) }} />
  )
  const mk = (id: string, cls: string) => (
    <marker id={id} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path className={cls} d="M1,1 L9,5 L1,9" /></marker>
  )
  const startOn = done('__start__') || allOk
  return (
    <svg className={`sg ${skeleton ? 'off' : ''} ${paused ? 'paused' : ''} ${onPick && !skeleton ? 'pickable' : ''}`} viewBox={`-8 -8 ${W + 16} ${H + 16}`} role="img" aria-label={label}>
      <defs>{mk('sg-ah', 'mk-n')}{mk('sg-ah-a', 'mk-a')}{mk('sg-ah-g', 'mk-g')}</defs>
      {es.map((e, i) => {
        const A = at(e.source), B = at(e.target)
        return A && B && A !== B ? <g key={i} className={`se ${skeleton ? 'sk' : edgeCls(e)}`}><path className="ln" d={path(A, B)} /></g> : null
      })}
      <g className={`sn start ${startOn ? (allOk ? 'ok' : 'done') : ''}`} transform={`translate(${b[0].x},${b[0].y})`}>
        <rect className="bg" width="112" height="34" rx="17" />
        {!skeleton && <>{icon('terminal', 13, 10)}<text className="nm" x="33" y="21.5" style={{ fontSize: 13 }}>Test input</text></>}
      </g>
      {list.map((a, i) => {
        const p = b[i + 1]
        const k = kinds?.[a.id]
        const pick = onPick && !skeleton
        return (
          <g
            key={a.id}
            className={`sn ${skeleton ? 'sk' : nodeCls(a.id)} ${selected === a.id ? 'sel' : ''}`}
            transform={`translate(${p.x},${p.y})`}
            {...(pick ? { role: 'button', tabIndex: 0, 'aria-label': `${a.name}: show its input and output`, onClick: () => onPick(a.id), onKeyDown: key(a.id) } : {})}
          >
            <rect className="halo" x="-3" y="-3" width={NW + 6} height={NH + 6} rx="11" />
            <rect className="bg" width={NW} height={NH} rx="8" />
            <rect className="kindbox" x="8" y="9" width="26" height="26" rx="6" />
            {!skeleton && (
              <>
                {k ? <g className="k1">{icon(k, 14, 15)}</g> : <g className="k0">{icon('node', 14, 15)}</g>}
                <text className={`nm ${k ? 'up' : ''}`} x="42" y="27">{a.name}</text>
                {k && <text className="meta" x="42" y="34">{KIND_LABEL[k]}</text>}
              </>
            )}
          </g>
        )
      })}
      <g className={`sn answer ${skeleton ? 'sk' : allOk || done('__end__') ? 'ok' : ''}`} transform={`translate(${b[n + 1].x},${b[n + 1].y})`}>
        <rect className="bg" width={NW} height={NH} rx="22" />
        {!skeleton && <text className="nm" x={NW / 2} y="27" textAnchor="middle">Answer</text>}
      </g>
      {tagBox && tag && (
        <g className="tagc" transform={`translate(${tagBox.x},${tagBox.y - 25})`}>
          <rect height="20" rx="5" width={tag.length * 6.9 + 18} />
          <text x="9" y="14.3">{tag}</text>
        </g>
      )}
    </svg>
  )
}
