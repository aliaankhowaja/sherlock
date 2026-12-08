import { useCallback, useEffect, useState } from 'react'
import type { Data, GraphView, Job, StepsView } from './model'

export interface Team {
  assistant_id: string
  graph_id: string
  name: string | null
}

export interface Info {
  source: 'langgraph' | 'langsmith'
  url: string
  sherlock_dir: string
  token?: string
  server_version?: string | null
  run?: { enabled: boolean; project: string | null; program: string | null; running_job: number | null }
}

/** Verified status of one node. The server computes it; the UI never upgrades it. */
export type NodeStatus = 'culprit' | 'cleared' | 'unverified' | 'abstained'

export interface NodeVerdict {
  node: string
  status: NodeStatus
  reason: string
  sets: string[][]
  clues: string[]
  /** Trial numbers that restored this node. */
  trials: number[]
  restore: unknown
  pruned: string | null
  tested: boolean
  on_path: boolean
}

export interface Summary {
  thread_id: string
  graph_id: string | null
  created: string | null
  status: 'found' | 'abstain'
  reason_code: string | null
  reason: string
  minimal_sets: string[][]
  complete: boolean
  trials_used: number | null
  fewer_pct: number | null
}

export interface AssertionResult {
  type: string
  pass: boolean
  score: number
  reason: string
  /** Optional: when the Python side writes them, shown as is. */
  expected?: string
  actual?: string
}

export interface CheckReport {
  pass: boolean
  results: AssertionResult[]
}

export interface Trial {
  n: number
  restored: string[]
  verdict: string
  label: 'fixes' | 'partly_helps' | 'does_not_help' | 'cannot_say'
  score: number | null
  reason: string
  elapsed_s?: number
  cassette_miss?: boolean
  check?: CheckReport | null
  gates?: string[]
}

export interface Clue {
  kind: string
  node: string | null
  detail: string
  strength?: string
}

export interface Source {
  kind: string
  created_at?: string
  thread_id?: string
  confirmed?: boolean
  eligible?: boolean
  why?: string
  differing_nodes?: string[]
  same_output_nodes?: string[]
}

export interface Artifact {
  created?: string
  /** How the cause was proven: its settings put back (`context`) or what it returned in the passing run (`output`). */
  operator_used?: 'context' | 'output'
  check?: CheckReport | null
  trials?: Trial[]
  clues?: Clue[]
  notes?: string[]
  limitations?: string[]
  unverified_sets?: string[][]
  counts?: Record<string, number>
  budget?: {
    max_trials?: number
    max_minutes?: number
    max_size?: number
    trials_used?: number
    elapsed_s?: number
  }
  pruning?: {
    nodes_on_path?: string[]
    candidates?: string[]
    pruned?: Record<string, string>
    pruned_ratio?: number
    exhaustive_trials?: number
    limitation?: string
  }
  trial_reduction?: { exhaustive_trials: number; trials_used: number; fewer_pct: number } | null
  known_good_source?: Source | null
  sources_considered?: Source[]
  other_sources?: { thread_id: string; status: string; minimal_sets: string[][]; reason_code: string | null }[]
  path_check?: { kept?: string[]; rejected?: Record<string, string> } | null
  intake?: { kind?: string; note?: string; expected?: string } | null
  gate_summary?: GateSummary
  /** Optional G1 scorer; scores only ordered the trials. Older artifacts carry a different shape here. */
  g1?: { scores?: { node: string; score: number | null }[] }
}

/** Per-gate counts (additive artifact field; any of them may be missing). */
export interface GateSummary {
  nodes_total?: number
  pruned_by_ancestry?: number
  pruned_other?: number
  g0_flagged?: number
  g1_nominated?: number
  g2_cut?: number
  g3_trials?: number
  exhaustive_count?: number
}

export interface Diagnosis {
  summary: Summary
  nodes: NodeVerdict[]
  artifact: Artifact
}

export interface DiagnosisList {
  dir: string
  diagnoses: Summary[]
  invalid: { file: string; error: string }[]
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** Read a JSON body. A non-JSON error page becomes a status error, not a parse error. */
export async function readJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    throw new Error(typeof data?.error === 'string' ? data.error : `request failed: ${res.status}`)
  }
  return data as T
}

export async function getJson<T>(url: string): Promise<T> {
  return readJson<T>(await fetch(url))
}

/** A LangGraph or LangSmith failure, named as the upstream rather than a blank screen. */
export function upstream(error: string | null): string | null {
  if (!error) return null
  if (/502|langgraph|langsmith|upstream|connection refused|ECONN|timed out/i.test(error)) {
    return `${error} The lab is not answering. Start it with make demo, then reload.`
  }
  return error
}

/** "2026-10-13T22:23:16.240887+00:00" -> "2026-10-13 22:23 UTC". */
export function when(iso: string | null | undefined): string {
  const m = iso && /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d)/.exec(iso)
  return m ? `${m[1]} ${m[2]}${/(Z|[+-]00:00)$/.test(iso) ? ' UTC' : ''}` : (iso ?? '')
}

/** First 8 and last 4 of a long id. Short ids are left whole. */
function clipId(id: string): string {
  return id.length > 12 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id
}

export function short(id: string | null): string {
  return id ? clipId(id) : '–'
}

interface Loaded<T> {
  url: string
  data: T | null
  error: string | null
}

/** Fetch `url` (null = do nothing). `reload` re-fetches; `loading` is derived, not stored. */
export function useJson<T>(url: string | null) {
  const [state, setState] = useState<Loaded<T> | null>(null)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    if (!url) return
    let cancelled = false
    getJson<T>(url)
      .then((data) => !cancelled && setState({ url, data, error: null }))
      .catch((e) => !cancelled && setState({ url, data: null, error: errorText(e) }))
    return () => {
      cancelled = true
    }
  }, [url, tick])

  const reload = useCallback(() => setTick((t) => t + 1), [])
  const fresh = state && state.url === url ? state : null
  return {
    data: fresh?.data ?? null,
    error: fresh?.error ?? null,
    loading: url !== null && fresh === null,
    reload,
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Typed fetchers: one per endpoint of docs/internal/notes/ui-api-contract.md. Same-origin `/api/*`.
// Errors throw `Error(<the server's plain words>)`; show them with `upstream()` / `errorText()`.
// ---------------------------------------------------------------------------------------------------------------

export interface Health {
  usable: boolean
  summary: string
  items: { id: string; label: string; ok: boolean; detail: string }[]
}

export interface RawRun {
  thread_id: string
  status: string
  assistant_id: string
  created_at: string
  metadata: Record<string, unknown>
}

export interface LogEvent {
  checkpoint_id: string
  step: number
  node: string | null
  writes: unknown
  error: string | null
  run_id: string | null
  created_at: string
}

export type Outcome = 'pass' | 'fail' | 'error' | 'no_output'

/** One row of `/api/runs/summary`. `outcome`, `output_key` are null (and `failed` empty) without a check. */
export interface RunRow {
  thread_id: string
  assistant_id: string
  graph_id: string
  created_at: string
  status: string
  input: Data
  outcome: Outcome | null
  output_key: string | null
  marked_wrong: 'wrong' | 'expected' | 'check' | null
  failed: string[]
}

export interface SessionRow {
  id: string
  command: string
  started_at: string
  finished_at: string
  exit_code: number | null
  cwd: string
  git_sha: string | null
  runs: number
  passed: number
  failed: number
  broke: number
  fixed: number
}

export interface Change {
  thread_id: string
  graph_id: string
  input: Data
  previous_thread_id: string
}

export interface SessionDetail {
  session: SessionRow
  runs: RunRow[]
  broke: Change[]
  fixed: Change[]
}

export interface AgentStat {
  node: string
  times_blamed: number
  runs_seen: number
  avg_duration_ms: number | null
  last_blamed_at: string | null
  flaky: boolean
}

export interface AgentsStats {
  assistant_id: string
  runs_sampled: number
  agents: AgentStat[]
}

export interface Overview {
  assistant_id: string
  pass_rate: { session_id: string; started_at: string; runs: number; passed: number; failed: number; pass_rate: number | null }[]
  top_blamed: { node: string; times_blamed: number }[]
  recent_diagnoses: Summary[]
}

/** Recorded setup of one node: code, git, and so on. Fields may be null when not recorded. */
export interface NodeSetup {
  code: { file: string; lines: string | number[] | null; source_hash: string | null; source: string | null } | null
  git_sha: string | null
  git_dirty: boolean | null
  [k: string]: unknown
}

export interface CallRecord {
  kind: string
  name: string
  status: number | string | null
  ok: boolean
  duration_ms: number | null
  headers: Record<string, string>
  llm: { model: string | null; settings: Data; messages: unknown[]; reply: unknown; tokens: Data | null } | null
  tool: { name: string; args: unknown; result: unknown } | null
}

export interface CallsStep {
  step: number
  checkpoint_step: number
  node: string
  occurrence: number
  task_id: string
  setup: NodeSetup
  calls: CallRecord[]
  /** With `?against=`; `null` = not recorded on one side. */
  diff?: Record<'matched' | 'code_changed' | 'git_changed' | 'prompt_changed' | 'model_changed' | 'settings_changed' | 'headers_changed' | 'tools_changed' | 'reply_changed', boolean | null>
}

export interface CallsView {
  steps: CallsStep[]
  nodes: Record<string, NodeSetup>
  node_diff?: Record<string, { code_changed: boolean | null; git_changed: boolean | null }>
}

export interface ProjectInfo {
  enabled: boolean
  dir: string | null
  langgraph_json?: { found: boolean; path: string | null; error: string | null }
  graphs?: { name: string; agents: number | null }[]
  langgraph_server?: { url: string; reachable: boolean }
  check?: { present: boolean; path: string | null; output_key: string }
  inputs?: { present: boolean; path: string | null; tests: number; with_expected: number; ids?: string[] }
  latest_session?: { id: string; command: string; started_at: string; finished_at: string; exit_code: number | null; result: 'pass' | 'fail' | 'error' } | null
}

export interface RulesView {
  file: string
  output_key: string
  rules: { type: string; value: string; note: string }[]
}

/** The user's app (the thing under test). `state` is the server's word, e.g. "running" or "stopped". */
export interface AppState {
  state: string
  url: string
  started_by_sherlock: boolean
}

export interface Recordings {
  cassette: { path: string; bytes: number }
  /** Shape not pinned by the contract: a count or a list. Check the live response before relying on it. */
  sessions: unknown
}

export interface PruneRequest {
  older_than_days: number
  dry_run: boolean
  /** Delete even runs in `unprotected` (the engine refuses those otherwise). */
  force?: boolean
}

/** `POST /api/recordings/prune`: what goes and what stays. `unprotected` is there when some runs to delete were recorded without
 *  `sherlock test --inputs`, so Sherlock cannot tell which are the passing runs the tests need. */
export interface PrunePlan {
  removed: { sessions: number; runs: string[]; calls: number; bytes: number }
  kept: { baseline_runs: string[]; diagnosed_runs: string[] }
  unprotected?: { runs: string[]; reason: string }
}

/** `GET /api/diagnoses/{id}/trials`: one row per experiment. */
export interface TrialRow {
  n: number
  restored: string[]
  verdict: string
  label: Trial['label']
  fork_node: string | null
  fork_thread: string | null
}

export interface ImportRequest {
  format: 'jsonl' | 'csv'
  text: string
  replace?: boolean
}

const enc = encodeURIComponent
const qs = (o: Record<string, string | number | undefined | null>) => {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v))
  const s = p.toString()
  return s ? `?${s}` : ''
}

let infoPromise: Promise<Info> | null = null
/** `/api/info`, fetched once (the token is random per server process). A failure is not cached. */
export function getInfo(): Promise<Info> {
  infoPromise ??= getJson<Info>('/api/info').catch((e) => {
    infoPromise = null
    throw e
  })
  return infoPromise
}

/** POST JSON with the guard token. */
export async function postJson<T>(url: string, body?: unknown): Promise<T> {
  const info = await getInfo()
  return readJson<T>(
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Sherlock-Token': info.token ?? '' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  )
}

export const api = {
  health: () => getJson<Health>('/api/health'),
  info: getInfo,
  teams: () => getJson<Team[]>('/api/teams'),
  runs: (q: { assistant_id?: string; limit?: number; offset?: number } = {}) => getJson<RawRun[]>(`/api/runs${qs(q)}`),
  logs: (threadId: string) => getJson<{ thread_id: string; events: LogEvent[] }>(`/api/logs${qs({ thread_id: threadId })}`),
  runsSummary: (q: { assistant_id?: string; thread_id?: string; limit?: number } = {}) => getJson<RunRow[]>(`/api/runs/summary${qs(q)}`),
  runSteps: (threadId: string) => getJson<StepsView>(`/api/runs/${enc(threadId)}/steps`),
  runCalls: (threadId: string, against?: string) => getJson<CallsView>(`/api/runs/${enc(threadId)}/calls${qs({ against })}`),
  /** The shareable export of a run. Content type is not pinned by the contract, so it is returned as text. */
  runExport: async (threadId: string) => {
    const res = await fetch(`/api/runs/${enc(threadId)}/export`)
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `request failed: ${res.status}`)
    return { contentType: res.headers.get('content-type') ?? '', body: await res.text() }
  },
  teamGraph: (assistantId: string) => getJson<GraphView>(`/api/teams/${enc(assistantId)}/graph`),
  diagnoses: () => getJson<DiagnosisList>('/api/diagnoses'),
  diagnosis: (threadId: string) => getJson<Diagnosis>(`/api/diagnoses/${enc(threadId)}`),
  diagnosisGraph: (threadId: string) => getJson<GraphView>(`/api/diagnoses/${enc(threadId)}/graph`),
  diagnosisTrials: (threadId: string) => getJson<TrialRow[]>(`/api/diagnoses/${enc(threadId)}/trials`),
  sessions: (assistantId?: string) => getJson<SessionRow[]>(`/api/sessions${qs({ assistant_id: assistantId })}`),
  session: (id: string) => getJson<SessionDetail>(`/api/sessions/${enc(id)}`),
  agentsStats: (assistantId?: string) => getJson<AgentsStats>(`/api/agents/stats${qs({ assistant_id: assistantId })}`),
  overview: (assistantId?: string) => getJson<Overview>(`/api/overview${qs({ assistant_id: assistantId })}`),
  rules: () => getJson<RulesView>('/api/rules'),
  recordings: () => getJson<Recordings>('/api/recordings'),
  project: () => getJson<ProjectInfo>('/api/project'),
  jobs: () => getJson<Job[]>('/api/jobs'),
  job: (id: number) => getJson<Job>(`/api/jobs/${id}`),
  app: () => getJson<AppState>('/api/app'),

  // Guarded POSTs (token sent for you).
  /** Start a diagnosis. `operator`: `auto` (default), `context` or `output`. Resolves to the job id. */
  diagnose: async (team: string, failed: string, good: string, operator?: 'auto' | 'context' | 'output') =>
    Number((await postJson<{ job_id: number }>('/api/diagnose', { assistant_id: team, failed_thread_id: failed, good_thread_id: good, operator })).job_id),
  /** "Wrong" button: mark a run as wrong. Resolves to the engine command that ran. */
  intake: async (failed: string, expected?: string, note?: string) =>
    (await postJson<{ command: string }>('/api/intake', { failed_thread_id: failed, expected: expected || undefined, note: note || undefined })).command,
  testsImport: (req: ImportRequest) => postJson<{ added: number; total: number; path: string }>('/api/tests/import', req),
  /** Start the tests. Poll the job (`kind: 'test'`). */
  testsRemove: (ids: string[]) => postJson<{ removed: number; total: number }>('/api/tests/remove', { ids }),
  testsRun: async (graph?: string) => Number((await postJson<{ job_id: number }>('/api/tests/run', graph ? { graph } : {})).job_id),
  testsAccept: (ids?: string[]) => postJson<{ command: string; session: string; accepted: unknown }>('/api/tests/accept', ids?.length ? { ids } : {}),
  appStart: () => postJson<AppState>('/api/app/start'),
  appStop: () => postJson<AppState>('/api/app/stop'),
  recordingsPrune: (req: PruneRequest) => postJson<PrunePlan>('/api/recordings/prune', req),
}
