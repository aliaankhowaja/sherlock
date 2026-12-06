import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { humanize } from '../lib/format'
import { Icon } from '../shell/Icon'
import { iconPaths, kindIcon, kindLabel } from '../shell/icons'
import { layoutSnake, type LNode } from './layout'
import type { CanvasEdge, CanvasNode, CanvasStatus, Chip } from './types'
import './canvas.css'

export interface CanvasProps {
  nodes: CanvasNode[]
  edges: CanvasEdge[]
  /** Tint per node id: caused it / changed / passing / not run. Missing = plain. */
  statusByNode?: Record<string, CanvasStatus>
  /** Round badge top right of a node (a count, e.g. failures caused). */
  badges?: Record<string, number | string>
  /** Value chips under nodes. */
  chips?: Record<string, Chip>
  /** Accent tag top right of a node ("Passing run" on an agent restored in a replay). */
  tags?: Record<string, string>
  selected?: string | null
  /** Single click, or Space on a focused node. */
  onSelect?: (id: string) => void
  /** Double click, or Enter on a focused node. */
  onOpen?: (id: string) => void
  /** Ids drawn faded (e.g. everything off the path being shown). */
  dim?: string[] | Set<string>
  /** Overlay drawn on the canvas (a banner at the top, a player at the bottom). Pointer events pass through the gaps. */
  children?: React.ReactNode
}

interface View {
  x: number
  y: number
  k: number
}
const MIN_K = 0.2
const MAX_K = 2
const FIT_MAX_K = 1.3 // a small graph does not blow up
const READ_K = 13 / 14 // below this titles are under 13 px: keep this scale and let the user pan
const PAD_X = 40
const PAD_TOP = 12
const PAD_BOTTOM = 56 // the zoom controls

let ctx: CanvasRenderingContext2D | null | undefined
/** Cut `text` with an ellipsis so it fits `max` px in the node font. */
function clip(text: string, max: number, font: string): string {
  ctx ??= document.createElement('canvas').getContext('2d')
  const w = (s: string) => (ctx ? ((ctx.font = font), ctx.measureText(s).width) : s.length * 7)
  if (w(text) <= max) return text
  let s = text
  while (s.length > 3 && w(`${s}…`) > max) s = s.slice(0, -1)
  return `${s.trimEnd()}…`
}

const tagW = (t: string) => Math.round(t.length * 6.1 + 14)

function fit(b: { x: number; y: number; w: number; h: number }, W: number, H: number, focus?: LNode): View {
  const aw = W - PAD_X
  const ah = H - PAD_TOP - PAD_BOTTOM
  const fk = Math.min(FIT_MAX_K, aw / b.w, ah / b.h)
  if (fk >= READ_K) return { k: fk, x: (W - b.w * fk) / 2 - b.x * fk, y: PAD_TOP + (ah - b.h * fk) / 2 - b.y * fk }
  // Too big to fit at a readable size: keep the readable size, anchored top-left, and bring the focused node into view.
  const k = READ_K
  let x = PAD_X / 2 - b.x * k
  let y = PAD_TOP - b.y * k
  if (focus) {
    const x2 = W / 2 - (focus.x + focus.w / 2) * k
    const y2 = (H - PAD_BOTTOM) / 2 - (focus.y + focus.h / 2) * k
    x = Math.min(x, Math.max(W - PAD_X / 2 - (b.x + b.w) * k, x2))
    y = Math.min(y, Math.max(H - PAD_BOTTOM - (b.y + b.h) * k, y2))
  }
  return { k, x, y }
}

export function Canvas({ nodes, edges, statusByNode = {}, badges = {}, chips = {}, tags = {}, selected = null, onSelect, onOpen, dim, children }: CanvasProps) {
  const stage = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const L = useMemo(() => layoutSnake(nodes, edges), [nodes, edges])
  const sig = L.nodes.map((n) => n.id).join('|')
  // A user view belongs to one graph; a different graph starts fitted again.
  const [mine, setMine] = useState<{ sig: string; view: View } | null>(null)
  const view = mine && mine.sig === sig ? mine.view : null
  const v = view ?? (size.w ? fit(L.bbox, size.w, size.h, selected ? L.byId[selected] : undefined) : { x: 0, y: 0, k: 1 })
  const setView = (nv: View) => setMine({ sig, view: nv })
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null)
  const dimmed = useMemo(() => new Set(dim ?? []), [dim])

  useEffect(() => {
    const el = stage.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const zoomAt = (px: number, py: number, f: number) => {
    const k = Math.min(MAX_K, Math.max(MIN_K, v.k * f))
    setView({ k, x: px - (px - v.x) * (k / v.k), y: py - (py - v.y) * (k / v.k) })
  }

  // React's onWheel is passive; the canvas must stop the page from zooming/scrolling.
  useEffect(() => {
    const el = stage.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) >= Math.abs(e.deltaX)) zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)))
      else setView({ ...v, x: v.x - e.deltaX })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  })

  const down = (e: PointerEvent) => {
    if (e.button !== 0 || (e.target as Element).closest('.cv-ui, .banner-area, .ocard-hit')) return
    drag.current = { x: e.clientX, y: e.clientY, vx: v.x, vy: v.y, moved: false }
  }
  const move = (e: PointerEvent) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (!d.moved && Math.hypot(dx, dy) > 4) {
      d.moved = true
      stage.current?.setPointerCapture(e.pointerId)
    }
    if (d.moved) setView({ ...v, x: d.vx + dx, y: d.vy + dy })
  }
  const up = () => {
    drag.current = null
  }

  const key = (e: KeyboardEvent, id: string) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      onOpen?.(id)
    } else if (e.key === ' ') {
      e.preventDefault()
      onSelect?.(id)
    }
  }

  const status = (id: string) => statusByNode[id]
  const edgeClass = (from: string, to: string) => {
    const f = status(from)
    const t = status(to)
    if (f === 'cause' && (t === 'changed' || t === 'cause' || to === L.nodes.find((n) => n.type === 'end')?.id)) return 'cause'
    if (f === 'changed' && (t === 'changed' || to === L.nodes.find((n) => n.type === 'end')?.id)) return 'changed'
    return ''
  }
  const hit = (x: number, y: number, w: number, h: number) =>
    L.nodes.some((n) => x < n.x + n.w + 2 && n.x - 2 < x + w && y < n.y + n.h + 2 && n.y - 2 < y + h)

  const nodeEl = (n: LNode) => {
    const s = status(n.id)
    const cls = ['n', n.type === 'node' ? s ?? '' : '', selected === n.id ? 'sel' : '', dimmed.has(n.id) ? 'faded' : '', n.type === 'start' ? 'start' : ''].join(' ')
    const label = n.node.label ?? (n.type === 'start' ? 'Test input' : n.type === 'end' ? 'Answer' : humanize(n.id))
    const common = {
      'data-id': n.id,
      transform: `translate(${n.x},${n.y})`,
      tabIndex: 0,
      role: 'button',
      'aria-label': `${label}${s === 'cause' ? ', caused it' : s === 'changed' ? ', changed' : s === 'notrun' ? ', not run' : ''}`,
      onKeyDown: (e: KeyboardEvent) => key(e, n.id),
      onClick: () => !drag.current?.moved && onSelect?.(n.id),
      onDoubleClick: () => onOpen?.(n.id),
    }
    if (n.type === 'start') {
      return (
        <g key={n.id} className={cls} {...common}>
          <rect className="bg" width={n.w} height={n.h} rx="17" />
          <svg className="ico" x="12" y="10" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" dangerouslySetInnerHTML={{ __html: iconPaths('terminal') }} />
          <text className="nm" x="32" y="22" style={{ fontSize: 13 }}>{label}</text>
        </g>
      )
    }
    if (n.type === 'end') {
      const state = s === 'pass' ? 'pass' : s === 'cause' ? 'fail' : ''
      return (
        <g key={n.id} className={`${cls} answer ${state}`} {...common}>
          <rect className="ring" x="-3" y="-3" width={n.w + 6} height={n.h + 6} rx="11" />
          <rect className="bg" width={n.w} height={n.h} rx="9" />
          <text className="nm" x="12" y="21">{label}</text>
          <text className="meta" x="12" y="38">{n.node.meta ?? 'final output'}</text>
        </g>
      )
    }
    const badge = badges[n.id]
    const bt = badge === undefined ? '' : String(badge)
    const swap = tags[n.id] ?? ''
    const tag = s === 'cause' ? 'Caused it' : ''
    const tagX = n.w - tagW(tag) - 8 - (bt ? 16 : 0)
    const meta = s === 'notrun' ? 'not run (branch skipped)' : n.node.meta ?? kindLabel(n.node.kind ?? null)
    const nm = clip(label, n.w - 42 - 8, '500 14px Geist, sans-serif')
    return (
      <g key={n.id} className={`${cls} ${bt ? 'blamed' : ''}`} {...common}>
        <rect className="halo" x="-3" y="-3" width={n.w + 6} height={n.h + 6} rx="11" />
        <rect className="ring" x="-3" y="-3" width={n.w + 6} height={n.h + 6} rx="11" />
        <rect className="bg" width={n.w} height={n.h} rx="8" />
        <rect className="kindbox" x="8" y="11" width="26" height="26" rx="6" />
        <svg className="ico" x="14" y="17" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" dangerouslySetInnerHTML={{ __html: iconPaths(kindIcon(n.node.kind ?? null)) }} />
        <text className="nm" x="42" y="21">{nm}</text>
        <text className="meta" x="42" y="38">
          {meta}
          {n.node.duration && s !== 'notrun' ? <tspan className="dur"> · {n.node.duration}</tspan> : null}
        </text>
        {tag ? (
          <g className="tag cause" transform={`translate(${tagX},-9)`}>
            <rect width={tagW(tag)} height="17" rx="4" />
            <text x="7" y="12.2">{tag}</text>
          </g>
        ) : null}
        {swap ? (
          <g className="tag swap" transform={`translate(${n.w - tagW(swap) - 8 - (bt ? 16 : 0)},-9)`}>
            <rect width={tagW(swap)} height="17" rx="4" />
            <text x="7" y="12.2">{swap}</text>
          </g>
        ) : null}
        {bt ? (
          <g className="tag cnt" transform={`translate(${n.w - 9},-7)`}>
            <circle r="9" cx="0" cy="7" />
            <text x="0" y="11" textAnchor="middle">{bt}</text>
          </g>
        ) : null}
      </g>
    )
  }

  const zoomBy = (f: number) => zoomAt(size.w / 2, size.h / 2, f)

  return (
    <div className="stage" ref={stage} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <svg className={`graph tb ${v.k < 0.895 ? 'g-zoomed-out' : ''}`} role="application" aria-label="Agent graph. Tab moves between agents, Enter opens an agent's details.">
        <defs>
          <marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M1,1 L9,5 L1,9" fill="none" stroke="context-stroke" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </marker>
        </defs>
        <g transform={`translate(${v.x.toFixed(1)},${v.y.toFixed(1)}) scale(${v.k.toFixed(4)})`}>
          {L.edges.map((e) => {
            const cls = edgeClass(e.from, e.to)
            const near = selected && (e.from === selected || e.to === selected) ? 'selnb' : ''
            const label = e.edge.label
            const w = label ? label.length * 6.4 + 10 : 0
            const showLabel = label && !e.flat && !hit(e.mid[0] - w / 2, e.mid[1] - 8, w, 16)
            const faded = dimmed.has(e.from) && dimmed.has(e.to) ? 'faded' : ''
            return (
              <g key={`${e.from}>${e.to}`} className={`e ${cls} ${near} ${faded} ${e.edge.conditional ? 'cond' : ''}`}>
                <path className="ln" d={e.d} markerEnd="url(#ah)" />
                {showLabel ? (
                  <g className="lbl" transform={`translate(${e.mid[0] - w / 2},${e.mid[1] - 8})`}>
                    <rect width={w} height="16" rx="4" />
                    <text x="5" y="11.5">{label}</text>
                  </g>
                ) : null}
              </g>
            )
          })}
          {L.nodes.map(nodeEl)}
        </g>
      </svg>
      <div className="ocards">
        {Object.entries(chips).map(([id, c]) => {
          const n = L.byId[id]
          if (!n) return null
          return (
            <div key={id} className={`ocard ${c.tone ?? ''}`} style={{ left: v.x + (n.x + n.w / 2) * v.k, top: v.y + (n.y + n.h + 6) * v.k }}>
              <b>{c.text}</b>
              {c.was ? <span className="was">{c.was}</span> : null}
            </div>
          )
        })}
      </div>
      {children ? <div className="banner-area">{children}</div> : null}
      <div className="cv-ui ctl">
        <button className="icon-btn" aria-label="Zoom out" title="Zoom out" onClick={() => zoomBy(1 / 1.25)}><Icon name="minus" size="sm" /></button>
        <span className="zoom">{Math.round(v.k * 100)}%</span>
        <button className="icon-btn" aria-label="Zoom in" title="Zoom in" onClick={() => zoomBy(1.25)}><Icon name="plus" size="sm" /></button>
        <button className="icon-btn" aria-label="Fit to view" title="Fit to view" onClick={() => setMine(null)}><Icon name="fit" size="sm" /></button>
      </div>
    </div>
  )
}
