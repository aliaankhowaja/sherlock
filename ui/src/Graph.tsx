import { useEffect, useMemo, useRef, useState } from 'react'
import { MARK_BADGE, MIN_PX, NAME_PX, edgePath, place, verdictBadge, type Badge, type Box } from './layout'
import { Legend, Minimap, NodeEl } from './GraphParts'
import type { Frame, GraphView, HandOff, Mark } from './model'

export interface GraphProps {
  graph: GraphView
  marks?: Record<string, Mark>
  frame?: Frame | null
  pulse?: number
  labels?: HandOff[]
  verdict?: boolean
  diff?: Set<string>
  relevant?: Set<string>
  selected?: string | null
  onSelect?: (id: string) => void
  /** Draw the legend under the graph. Defaults to on for a verdict graph. */
  legend?: boolean
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, Math.max(lo, hi)))
const short = (k: string, n: number) => (k.length > n ? `${k.slice(0, n - 1)}…` : k)
const MAX_SCALE = 1.25
const EDGE_PX = 12
/** A window of size w by h centred on b, kept inside c (centred in c along an axis where it is larger). */
const around = (b: Box, c: Box, w: number, h: number): Box => {
  const at = (mid: number, len: number, whole: number) => (len >= whole ? (whole - len) / 2 : clamp(mid - len / 2, 0, whole - len))
  return { x: at(b.x + b.w / 2, w, c.w), y: at(b.y + b.h / 2, h, c.h), w, h }
}
const zoom = (v: Box, f: number, px = v.x + v.w / 2, py = v.y + v.h / 2): Box => ({ x: px - (px - v.x) * f, y: py - (py - v.y) * f, w: v.w * f, h: v.h * f })

/** The pipeline graph: server layout, stage bands, pan and zoom for large teams, search, follow the running node. */
export default function Graph(p: GraphProps) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [vb, setVb] = useState<Box | null>(null)
  const [follow, setFollow] = useState(true)
  const [query, setQuery] = useState('')
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<{ x: number; y: number; v: Box } | null>(null)
  const L = useMemo(() => place(p.graph, collapsed), [p.graph, collapsed])
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const content: Box = { x: 0, y: 0, w: L.width, h: L.height }
  // a graph whose names would fall under MIN_PX on screen when fitted whole is panned instead
  const big = L.nodes.length > 14 || L.width > 1500 || (!!size && (size.w / L.width) * NAME_PX < MIN_PX)
  const stageOf = (id: string) => [...L.groups].find(([s, ids]) => collapsed.has(s) && ids.includes(id))?.[0]
  const boxOf = (id: string) => {
    const s = stageOf(id)
    return L.boxes.get(s ? `stage:${s}` : id)
  }
  const f = p.frame
  const focus = f?.node ? boxOf(f.node) : undefined
  // the first blamed node in a verdict: a panned view opens at the start, moved only as far as needed to show it
  const key = L.nodes.filter((n) => p.verdict && (n.status === 'culprit')).map((n) => L.boxes.get(n.id)).filter((b): b is Box => !!b)
  const keyBox: Box | undefined = key.sort((a, b) => a.x - b.x)[0]
  // a window of the container's own shape, so nothing is letterboxed: whole graph centred if it fits, else the start (moved on to show `at`)
  const windowAt = (s: number, at?: Box): Box => {
    const w = size!.w / s
    const h = size!.h / s
    let x0 = at ? Math.max(0, at.x + at.w + 40 - w) : 0
    // a left edge that would slice through a node moves to just after it, while `at` stays in view
    for (const b of [...L.boxes.values()].sort((a, c) => a.x - c.x)) if (b.x < x0 && x0 < b.x + b.w && (!at || b.x + b.w + 12 < at.x)) x0 = b.x + b.w + 12
    return { x: w >= content.w ? (content.w - w) / 2 : clamp(x0, 0, content.w - w), y: h >= content.h ? (content.h - h) / 2 : clamp(at ? at.y + at.h / 2 - h / 2 : 0, 0, content.h - h), w, h }
  }
  const sFit = size ? Math.min(size.w / content.w, size.h / content.h) : 1
  const fitAll = size ? windowAt(Math.min(MAX_SCALE, sFit)) : content
  // too wide to read when fitted whole: fit the height instead and pan sideways
  const home: Box = !big || !size ? content : sFit * NAME_PX >= MIN_PX ? fitAll : windowAt(Math.min(MAX_SCALE, Math.max(size.h / content.h, MIN_PX / NAME_PX)), keyBox)
  const view = vb ?? (big && follow && focus && size ? around(focus, content, home.w, home.h) : home)
  const pxScale = size ? Math.min(size.w / view.w, size.h / view.h) : 1
  const q = query.trim().toLowerCase()
  const matches = new Set(q ? L.nodes.filter((n) => n.role === 'node' && n.id.toLowerCase().includes(q)).map((n) => n.id) : [])

  useEffect(() => {
    const el = svg.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!big && !e.ctrlKey) return
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const v = el.viewBox.baseVal
      const s = Math.max(v.width / r.width, v.height / r.height)
      const px = v.x - (r.width * s - v.width) / 2 + (e.clientX - r.left) * s
      const py = v.y - (r.height * s - v.height) / 2 + (e.clientY - r.top) * s
      setFollow(false)
      setVb(zoom({ x: v.x, y: v.y, w: v.width, h: v.height }, e.deltaY > 0 ? 1.15 : 1 / 1.15, px, py))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [big])

  useEffect(() => {
    const el = svg.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // the layout changes size, so a panned or zoomed view would be stale: refit
  const regroup = (next: Set<string>) => {
    setCollapsed(next)
    setVb(null)
  }
  const pick = (id: string) => {
    if (id.startsWith('stage:')) regroup(new Set([...collapsed].filter((x) => x !== id.slice(6))))
    else p.onSelect?.(id)
  }
  const keysOf = (s: string, t: string) => p.labels?.find((e) => e.source === s && e.target === t)?.keys
  const classOf = (id: string) => {
    const n = L.nodes.find((x) => x.id === id)
    if (!n) return ''
    const mark = p.marks?.[id]
    const dim = (p.relevant && n.role === 'node' && !id.startsWith('stage:') && !p.relevant.has(id)) || (q && !matches.has(id))
    const isFocus = !!f?.node && boxOf(f.node) === L.boxes.get(id)
    return ['gn', p.verdict && n.status ? `st-${n.status}` : '', mark && !p.verdict ? `mk-${mark}` : '', isFocus ? `is-focus ph-${f?.phase ?? ''}` : '', p.selected === id ? 'is-sel' : '', n.verdict?.pruned ? 'is-pruned' : '', dim ? 'is-dim' : '', matches.has(id) ? 'is-match' : ''].filter(Boolean).join(' ')
  }
  const toFit = () => {
    setFollow(false)
    setVb(big ? fitAll : null)
  }

  const active = f?.edge
  return (
    <div className={`gwrap${big ? ' is-big' : ''}`}>
      <div className="gtools" data-noshare>
        {L.nodes.length > 8 && (
          <input type="search" placeholder="Find a node" aria-label="Find a node" value={query} onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              const b = e.key === 'Enter' ? L.boxes.get([...matches][0] ?? '') : undefined
              if (b) { setFollow(false); setVb(around(b, content, view.w, view.h)) }
            }} />
        )}
        {L.groups.size > 0 && <button type="button" onClick={() => regroup(collapsed.size ? new Set() : new Set(L.groups.keys()))}>{collapsed.size ? 'Expand stages' : 'Group by stage'}</button>}
        {big && f !== undefined && <button type="button" aria-pressed={follow && !vb} onClick={() => { setVb(null); setFollow(true) }}>Follow</button>}
        <button type="button" aria-label="Zoom out" onClick={() => { setFollow(false); setVb(zoom(view, 1.25)) }}>−</button>
        <button type="button" aria-label="Zoom in" onClick={() => { setFollow(false); setVb(zoom(view, 0.8)) }}>+</button>
        <button type="button" onClick={toFit}>Fit</button>
        {big && <button type="button" onClick={() => { setFollow(true); setVb(null) }}>Reset view</button>}
      </div>
      <svg ref={svg} className={`graph${big ? ' graph-big' : ''}${pxScale * NAME_PX < 8 ? ' is-far' : ''}${pxScale * EDGE_PX < 9 ? ' lo-edge' : ''}`} viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`} style={big ? { maxHeight: Math.ceil(L.height * MAX_SCALE) } : { maxWidth: L.width }} role="img" aria-label="Pipeline graph"
        onPointerDown={(e) => {
          if (!(e.target as Element).classList.contains('gbg')) return
          drag.current = { x: e.clientX, y: e.clientY, v: view }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d) return
          const r = e.currentTarget.getBoundingClientRect()
          const s = Math.max(d.v.w / r.width, d.v.h / r.height)
          setFollow(false)
          setVb({ ...d.v, x: d.v.x - (e.clientX - d.x) * s, y: d.v.y - (e.clientY - d.y) * s })
        }}
        onPointerUp={() => { drag.current = null }}>
        <defs>
          <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" className="ge-head" /></marker>
        </defs>
        <rect className="gbg" x={-5000} y={-5000} width={20000} height={20000} />
        {[...L.groups].filter(([s]) => !collapsed.has(s)).map(([s, ids]) => {
          const bs = ids.map((id) => L.boxes.get(id)).filter((b): b is Box => !!b)
          const x = Math.min(...bs.map((b) => b.x)) - 10
          const y = Math.min(...bs.map((b) => b.y)) - 24
          return (
            <g key={s} className="gband" onClick={() => setCollapsed(new Set([...collapsed, s]))}>
              <title>Stage {s}: click to collapse</title>
              <rect x={x} y={y} width={Math.max(...bs.map((b) => b.x + b.w)) - x + 10} height={Math.max(...bs.map((b) => b.y + b.h)) - y + 10} rx={4} />
              <text x={x + 8} y={y + 15}>{s}</text>
            </g>
          )
        })}
        {L.edges.map((e, i) => {
          const A = L.boxes.get(e.source)
          const B = L.boxes.get(e.target)
          if (!A || !B) return null
          const { d, mx, my } = edgePath(A, B, e.back)
          const on = !!active && boxOf(active.source) === A && boxOf(active.target) === B
          const keys = (on ? active?.keys : undefined) ?? keysOf(e.source, e.target)
          const label = keys?.length ? (keys.length > 1 ? `${short(keys[0], 9)} +${keys.length - 1}` : short(keys[0], 12)) : ''
          return (
            <g key={i} className={`ge${on ? ' is-on' : ''}${e.conditional ? ' is-cond' : ''}`}>
              <path d={d} pathLength={100} markerEnd="url(#arrow)" />
              {on && <path key={p.pulse} className="ge-pulse" d={d} pathLength={100} />}
              {label && <text x={mx} y={my} textAnchor="middle" className="ge-label"><title>{keys?.join(', ')}</title>{label}</text>}
            </g>
          )
        })}
        {L.nodes.map((n) => {
          const b = L.boxes.get(n.id)
          if (!b) return null
          const mark = p.marks?.[n.id]
          const isFocus = !!f?.node && boxOf(f.node) === b
          const badge: Badge | null = p.verdict && n.status ? verdictBadge(n) : isFocus && f?.phase === 'in' ? ['dot', 'running'] : isFocus && f?.phase === 'edge' ? ['arrow', 'receiving'] : mark ? MARK_BADGE[mark] : null
          return <NodeEl key={n.id} n={n} b={b} cls={classOf(n.id)} badge={badge} diff={!!p.diff?.has(n.id)} cause={!!p.verdict && n.status === 'culprit'} onSelect={pick} />
        })}
      </svg>
      <div className="gfoot">
        {(p.legend ?? p.verdict) && <Legend nodes={L.nodes} diff={!!p.diff?.size} />}
        {big && <Minimap boxes={L.boxes} classOf={classOf} width={L.width} height={L.height} view={view} onJump={(x, y) => { setFollow(false); setVb(around({ x, y, w: 0, h: 0 }, content, view.w, view.h)) }} />}
      </div>
    </div>
  )
}
