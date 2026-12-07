// Snake layout: agents in order, rows of four, odd rows run right to left, so a long chain fits a landscape screen.
// The Test input pill sits above slot 0; the Answer (role "end") takes the slot after the last agent.
import type { CanvasEdge, CanvasNode } from './types'

export const GEO = { NW: 172, NH: 48, XP: 226, YP: 92, SW: 112, SH: 34, PER_ROW: 4 }

export interface LNode {
  id: string
  type: 'start' | 'end' | 'node'
  node: CanvasNode
  x: number
  y: number
  w: number
  h: number
  col: number
  row: number
}

export interface LEdge {
  edge: CanvasEdge
  from: string
  to: string
  d: string
  /** Midpoint of the curve, where its label sits. */
  mid: [number, number]
  flat: boolean
}

export interface Layout {
  nodes: LNode[]
  byId: Record<string, LNode>
  edges: LEdge[]
  bbox: { x: number; y: number; w: number; h: number }
}

const ord = (a: CanvasNode, b: CanvasNode) => (a.layer ?? 0) - (b.layer ?? 0) || (a.row ?? 0) - (b.row ?? 0)

function geom(A: LNode, B: LNode): { d: string; mid: [number, number]; flat: boolean } {
  let p: [number, number][]
  let flat = false
  if (A.row === B.row && Math.abs(A.col - B.col) === 1) {
    flat = true
    const right = B.x > A.x
    const p0: [number, number] = [right ? A.x + A.w : A.x, A.y + A.h / 2]
    const p3: [number, number] = [right ? B.x : B.x + B.w, B.y + B.h / 2]
    const d = (p3[0] - p0[0]) / 2
    p = [p0, [p0[0] + d, p0[1]], [p3[0] - d, p3[1]], p3]
  } else if (A.row === B.row) {
    // not neighbours: arc over the nodes in between
    const p0: [number, number] = [A.x + A.w / 2, A.y]
    const p3: [number, number] = [B.x + B.w / 2, B.y]
    p = [p0, [p0[0], p0[1] - 44], [p3[0], p3[1] - 44], p3]
  } else {
    const down = B.y > A.y
    const p0: [number, number] = [A.x + A.w / 2, down ? A.y + A.h : A.y]
    const p3: [number, number] = [B.x + B.w / 2, down ? B.y : B.y + B.h]
    const d = Math.max(18, Math.abs(p3[1] - p0[1]) / 2) * (down ? 1 : -1)
    p = [p0, [p0[0], p0[1] + d], [p3[0], p3[1] - d], p3]
  }
  const mid = [0, 1].map((i) => 0.125 * p[0][i] + 0.375 * p[1][i] + 0.375 * p[2][i] + 0.125 * p[3][i]) as [number, number]
  return { d: `M${p[0]} C${p[1]} ${p[2]} ${p[3]}`, mid, flat }
}

export function layoutSnake(nodes: CanvasNode[], edges: CanvasEdge[]): Layout {
  const { NW, NH, XP, YP, SW, SH, PER_ROW } = GEO
  const starts = nodes.filter((n) => n.role === 'start')
  const ends = nodes.filter((n) => n.role === 'end')
  const mids = nodes.filter((n) => n.role !== 'start' && n.role !== 'end').sort(ord)
  const out: LNode[] = []
  starts.forEach((n, i) =>
    out.push({ id: n.id, type: 'start', node: n, x: i * XP + (NW - SW) / 2, y: -YP + (NH - SH) / 2, w: SW, h: SH, col: i, row: -1 }),
  )
  ;[...mids, ...ends].forEach((n, i) => {
    const row = Math.floor(i / PER_ROW)
    const c = i % PER_ROW
    const col = row % 2 ? PER_ROW - 1 - c : c
    out.push({ id: n.id, type: n.role === 'end' ? 'end' : 'node', node: n, x: col * XP, y: row * YP, w: NW, h: NH, col, row })
  })
  const byId = Object.fromEntries(out.map((n) => [n.id, n]))
  const seen = new Set<string>()
  const le: LEdge[] = []
  for (const e of edges) {
    const A = byId[e.source]
    const B = byId[e.target]
    const key = `${e.source}>${e.target}`
    if (!A || !B || A === B || seen.has(key)) continue
    seen.add(key)
    le.push({ edge: e, from: e.source, to: e.target, ...geom(A, B) })
  }
  if (!out.length) return { nodes: out, byId, edges: le, bbox: { x: 0, y: 0, w: 1, h: 1 } } // min/max of nothing is +-Infinity
  const x0 = Math.min(...out.map((n) => n.x), 0)
  const y0 = Math.min(...out.map((n) => n.y)) - 24 // room for the tags above a node
  const x1 = Math.max(...out.map((n) => n.x + n.w))
  const y1 = Math.max(...out.map((n) => n.y + n.h))
  return { nodes: out, byId, edges: le, bbox: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } }
}
