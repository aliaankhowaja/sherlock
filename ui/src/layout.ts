import type { GEdge, GlyphName, GNode, GraphView, Mark } from './model'
import type { NodeStatus } from './api'
import { STATUS_LABEL } from './terms'

export const W = 148
export const H = 58
export const ROW = 86
export const PAD = 22
/** Room between two columns for the edges and their labels. */
const GAP = 80
export const MAX_W = 224
/** Name text size in graph units; the fit never lets it drop under MIN_PX on screen. */
export const NAME_PX = 14
export const KIND_PX = 11
export const KIND_SPACE = 0.63
export const BADGE_PX = 12
export const TAG_PX = 11
/** Space between the kind word and the status mark on a box's bottom row. */
export const BADGE_GAP = 8
export const MIN_PX = 11

let ctx: CanvasRenderingContext2D | null | undefined
/** Width of text in graph units, measured with the UI font; a rough per-letter guess where there is no canvas. */
export function measure(text: string, px: number, weight = 600, spacing = 0): number {
  if (ctx === undefined) ctx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')
  if (!ctx) return text.length * px * 0.6 + text.length * spacing
  ctx.font = `${weight} ${px}px ${getComputedStyle(document.documentElement).getPropertyValue('--display') || 'sans-serif'}`
  return ctx.measureText(text).width + text.length * spacing
}

/** The text cut with an ellipsis until it fits in `max` graph units. */
export function clip(text: string, max: number, px: number, weight = 600, spacing = 0): string {
  if (measure(text, px, weight, spacing) <= max) return text
  let t = text
  while (t.length > 1 && measure(`${t}…`, px, weight, spacing) > max) t = t.slice(0, -1)
  return `${t.trimEnd()}…`
}

export const nameOf = (n: GNode) => (n.id.startsWith('stage:') ? n.id.slice(6) : n.id)

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export interface Placed {
  nodes: GNode[]
  edges: GEdge[]
  boxes: Map<string, Box>
  groups: Map<string, string[]>
  width: number
  height: number
}

/** A node's stage is the name before the first `.`, `/`, `:` or `_`. */
function stageOf(n: GNode): string | null {
  const m = /^([A-Za-z0-9]+)[._/:]/.exec(n.id)
  return m ? m[1] : null
}

/** Stages worth drawing: at least two of them, each with two or more nodes. */
export function stages(g: GraphView): Map<string, string[]> {
  const all = new Map<string, string[]>()
  for (const n of g.nodes) {
    if (n.role !== 'node') continue
    const s = stageOf(n)
    if (s) all.set(s, [...(all.get(s) ?? []), n.id])
  }
  const keep = new Map([...all].filter(([, ids]) => ids.length >= 2))
  return keep.size >= 2 ? keep : new Map()
}

const RANK: Record<NodeStatus, number> = { culprit: 4, abstained: 3, cleared: 2, unverified: 1 }

/** Place nodes from the server's layer/row, collapse chosen stages into one box, and never let two boxes overlap. */
export function place(g: GraphView, collapsed: Set<string>): Placed {
  const groups = stages(g)
  const owner = new Map<string, string>()
  for (const [s, ids] of groups) if (collapsed.has(s)) for (const id of ids) owner.set(id, `stage:${s}`)
  const nodes: GNode[] = g.nodes.filter((n) => !owner.has(n.id))
  for (const [s, ids] of groups) {
    if (!collapsed.has(s)) continue
    const members = g.nodes.filter((n) => ids.includes(n.id))
    const worst = members.map((m) => m.status).filter((x): x is NodeStatus => !!x).sort((a, b) => RANK[b] - RANK[a])[0] ?? null
    nodes.push({
      id: `stage:${s}`, role: 'node', kind: null, status: worst, reason: `${members.length} nodes`,
      layer: Math.min(...members.map((m) => m.layer)), row: members.reduce((t, m) => t + m.row, 0) / members.length,
      verdict: null, faults: [],
    })
  }
  const key = (id: string) => owner.get(id) ?? id
  const seen = new Set<string>()
  const edges: GEdge[] = []
  for (const e of g.edges) {
    const s = key(e.source)
    const t = key(e.target)
    if (s === t || seen.has(`${s}>${t}`)) continue
    seen.add(`${s}>${t}`)
    edges.push({ ...e, source: s, target: t })
  }

  const boxes = new Map<string, Box>()
  const byLayer = new Map<number, GNode[]>()
  for (const n of nodes) byLayer.set(n.layer, [...(byLayer.get(n.layer) ?? []), n])
  // a box is as wide as its name, but never narrower than its kind and status word need
  const words = [...Object.values(STATUS_LABEL), ...Object.values(MARK_BADGE).map((b) => b[1]), PRUNED_BADGE[1]]
  const bottom = 10 + Math.max(...['CODE', 'TOOL', 'LLM'].map((k) => measure(k, KIND_PX, 600, KIND_SPACE))) + BADGE_GAP + 18 + Math.max(...words.map((t) => measure(t, BADGE_PX))) + 10
  const tags = 8 + measure(CAUSE_TAG, TAG_PX, 700, 0.3) + 12 + 6 + measure(DIFFERS_BADGE[1], TAG_PX, 700, 0.3) + 12 + 8
  const minW = Math.ceil(Math.max(W, bottom, tags))
  const widthOf = (n: GNode) => (n.role !== 'node' ? 64 : Math.min(MAX_W, Math.max(minW, Math.ceil(measure(nameOf(n), NAME_PX, 700)) + 24)))
  let maxY = 0
  let x = PAD
  for (const layer of [...byLayer.keys()].sort((a, b) => a - b)) {
    const list = byLayer.get(layer) ?? []
    list.sort((a, b) => a.row - b.row)
    const colW = Math.max(...list.map(widthOf))
    let prev = -Infinity
    for (const n of list) {
      const y = Math.max(PAD + n.row * ROW, prev + ROW)
      prev = y
      const w = widthOf(n)
      const h = n.role !== 'node' ? 26 : H
      boxes.set(n.id, { x: x + (colW - w) / 2, y: y + (H - h) / 2, w, h })
      maxY = Math.max(maxY, y)
    }
    x += colW + GAP
  }
  const back = edges.some((e) => e.back) ? 34 : 0
  return { nodes, edges, boxes, groups, width: Math.max(x - GAP + PAD, 2 * PAD), height: maxY + H + PAD + back }
}

/** SVG path for an edge, plus where its label goes. Back edges loop underneath. */
export function edgePath(A: Box, B: Box, back: boolean) {
  if (back || B.x <= A.x) {
    const y = Math.max(A.y + A.h, B.y + B.h) + 30
    return { d: `M${A.x + A.w / 2},${A.y + A.h} C${A.x + A.w / 2},${y} ${B.x + B.w / 2},${y} ${B.x + B.w / 2},${B.y + B.h}`, mx: (A.x + B.x + A.w) / 2, my: y - 4 }
  }
  const x1 = A.x + A.w
  const y1 = A.y + A.h / 2
  const x2 = B.x
  const y2 = B.y + B.h / 2
  const c = (x2 - x1) / 2
  return { d: `M${x1},${y1} C${x1 + c},${y1} ${x2 - c},${y2} ${x2},${y2}`, mx: (x1 + x2) / 2, my: (y1 + y2) / 2 - 7 }
}

export type Badge = [GlyphName, string]

export const MARK_BADGE: Record<Mark, Badge> = {
  ran: ['check', 'ran'],
  error: ['cross', 'error'],
  restored: ['restore', 'restored'],
  pruned: ['dash', 'skipped'],
  candidate: ['diamond', 'to test'],
  pass: ['check', 'passed'],
  fail: ['cross', 'failed'],
}

export const STATUS_BADGE: Record<NodeStatus, Badge> = {
  culprit: ['bang', STATUS_LABEL.culprit],
  cleared: ['check', STATUS_LABEL.cleared],
  abstained: ['question', STATUS_LABEL.abstained],
  unverified: ['ring', STATUS_LABEL.unverified],
}

export const PRUNED_BADGE: Badge = ['dash', 'Not tested']
export const DIFFERS_BADGE: Badge = ['ring', 'Output differs']
export const CAUSE_TAG = 'cause'

export function verdictBadge(n: GNode): Badge | null {
  if (!n.status) return null
  if (n.status === 'unverified' && n.verdict?.pruned) return PRUNED_BADGE
  return STATUS_BADGE[n.status]
}

