import type { Kind } from '../lib/model'

export type CanvasStatus = 'cause' | 'changed' | 'pass' | 'notrun'

/** `GNode` from the API fits as is. */
export interface CanvasNode {
  id: string
  role?: 'start' | 'end' | 'node'
  kind?: Kind
  /** Display name. Default: the id, humanised. Start = "Test input", end = "Answer". */
  label?: string
  /** Second line instead of the kind ("not run", "wrong answer"). */
  meta?: string
  /** Shown after the kind, e.g. "41 ms". */
  duration?: string
  /** Order hints from the server layout; nodes are placed by (layer, row), else in the given order. */
  layer?: number
  row?: number
}

/** `GEdge` from the API fits as is. */
export interface CanvasEdge {
  source: string
  target: string
  conditional?: boolean
  /** Short data label ("fees"); drawn on cause/changed edges and edges of the selected agent. */
  label?: string
}

/** A value hanging under a node, e.g. `fees 54,000` with `was` the old value. */
export interface Chip {
  text: string
  was?: string
  tone?: 'chg' | 'ok'
}
