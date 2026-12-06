import type { GraphView } from '../lib/model'
import type { CanvasEdge, CanvasNode, CanvasStatus } from './types'

/** A `GraphView` from `/api/teams/{id}/graph` or `/api/diagnoses/{id}/graph` as Canvas props. Culprits get the "caused it" tint. */
export function fromGraph(g: GraphView): { nodes: CanvasNode[]; edges: CanvasEdge[]; statusByNode: Record<string, CanvasStatus> } {
  const statusByNode: Record<string, CanvasStatus> = {}
  for (const n of g.nodes) if (n.status === 'culprit') statusByNode[n.id] = 'cause'
  return { nodes: g.nodes, edges: g.edges, statusByNode }
}
