import type { Health, NodeStatus, NodeVerdict } from './api'

export type Kind = 'deterministic' | 'llm' | 'tool' | null
export type Data = Record<string, unknown>

export interface HandOff {
  source: string
  target: string
  keys: string[]
}

export interface RunStep {
  index: number
  step: number
  node: string
  kind: Kind
  input: Data
  changed: string[]
  input_from: { node: string; keys: string[] }[]
  output: Data | null
  error: string | null
  duration_ms: number | null
  started_at?: string | null
  finished_at?: string | null
  log: string[]
}

export interface StepsView {
  health?: Health
  server_version?: string | null
  thread_id: string
  graph_id: string | null
  assistant_id?: string | null
  note: string | null
  final_state: Data
  steps: RunStep[]
  edges: HandOff[]
}

export interface GNode {
  id: string
  role: 'start' | 'end' | 'node'
  kind: Kind
  status: NodeStatus | null
  reason: string
  layer: number
  row: number
  verdict: NodeVerdict | null
  faults: string[]
}

export interface GEdge {
  source: string
  target: string
  conditional: boolean
  back: boolean
  /** True when this edge was on the recorded path of the diagnosed run. */
  on_path?: boolean
}

export interface GraphView {
  nodes: GNode[]
  edges: GEdge[]
  layers?: number
  rows?: number
  note: string | null
  known_good_source: string | null
}

export interface RerunStep {
  node: string
  step: number
  restored: boolean
  input: Data
  output: Data | null
  error: string | null
}

export interface SourceNote {
  thread_id?: string
  eligible?: boolean
  why?: string
}

/** Progress events a job emits (`node` = the test run's per-test progress). Anything else is ignored by the stage. */
export type JobEvent =
  | { event: 'start'; at_ms: number; thread_id?: string; nodes_on_path?: unknown }
  | { event: 'check'; at_ms: number; pass?: boolean; failed?: unknown }
  | { event: 'sources'; at_ms: number; sources?: SourceNote[] }
  | { event: 'plan'; at_ms: number; max_trials?: number; pruned?: Record<string, string>; candidates?: string[] }
  | { event: 'trial_start'; at_ms: number; n?: number; restored?: string[] }
  | { event: 'fork'; at_ms: number; fork_node?: string; fork_thread?: string }
  | { event: 'resume'; at_ms: number }
  | { event: 'rerun'; at_ms: number; steps?: RerunStep[] }
  | { event: 'trial'; at_ms: number; n?: number; verdict?: string; label?: string; reason?: string; elapsed_s?: number; restored?: string[] }
  | { event: 'done'; at_ms: number; status?: string; reason?: string; minimal_sets?: string[][]; trials_used?: number }
  | { event: 'node'; at_ms: number; index: number; total: number; id: string; thread_id: string; node: string }
  | { event: 'g1'; at_ms: number }

export interface Job {
  id: number
  graph_id: string | null
  failed: string
  good: string
  command: string
  state: 'running' | 'done' | 'failed'
  events: JobEvent[]
  log: string[]
  exit_code: number | null
  error: string | null
  artifact_id: string | null
  started_ms?: number | null
  finished_ms?: number | null
  /** `test` = a run of the tests: `graph_id`/`failed`/`good` are empty, `result` is the engine's output. */
  kind?: 'diagnose' | 'test'
  result?: TestRunResult | null
}

export interface TestRunResult {
  session: string
  results: { id: string; graph: string; thread_id: string; outcome: 'pass' | 'fail' | 'error' | 'unchecked'; output: unknown }[]
}

/** The run's own input is the start marker, not a team node. */
export function nodeName(id: string): string {
  return id === '__start__' ? 'run input' : id
}

/** A millisecond offset as `1.25s`, matching the job checklist and the replay log. */
export function clock(ms: number): string {
  return `${(ms / 1000).toFixed(2)}s`
}

export function value(v: unknown, max = 80, collapse = true): string {
  if (collapse && Array.isArray(v) && v.length > 1) return `[${v.length} items]`
  const s = typeof v === 'string' ? JSON.stringify(v) : JSON.stringify(v ?? null)
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}
