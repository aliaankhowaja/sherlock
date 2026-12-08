// Pure helpers for the setup flow (no React), so logic.check.ts can run them under node.
import type { CallsView } from '../lib/api.ts'

/** A progress event of a test run. `node` = an agent finished; `test` = a whole test finished. */
export interface RunEvent {
  event: string
  index?: number
  total?: number
  id?: string
  node?: string
  thread_id?: string | null
  outcome?: string
}

export interface TestRow {
  index: number
  id: string
  thread_id: string | null
  /** run = started, not finished; bad = the test could not run (the app raised, timed out). */
  state: 'run' | 'done' | 'bad'
  outcome?: string
  /** Agents that have finished for this test, in the order they finished. */
  nodes: string[]
}

/** What the first `shown` events say: one row per test seen so far (events carry the 1-based test index). */
export function runView(events: RunEvent[], shown: number) {
  const rows = new Map<number, TestRow>()
  let total = 0
  let last: number | null = null
  for (const e of events.slice(0, shown)) {
    if ((e.event !== 'node' && e.event !== 'test') || e.index === undefined) continue
    total = e.total ?? total
    const row = rows.get(e.index) ?? { index: e.index, id: e.id ?? `test ${e.index}`, thread_id: null, state: 'run' as const, nodes: [] }
    rows.set(e.index, row)
    last = e.index
    if (e.thread_id) row.thread_id = e.thread_id
    if (e.event === 'node' && e.node) row.nodes.push(e.node)
    if (e.event === 'test') {
      row.state = e.outcome === 'error' ? 'bad' : 'done'
      row.outcome = e.outcome
    }
  }
  const list = [...rows.values()].sort((a, b) => a.index - b.index)
  return { total, rows: list, current: last === null ? null : rows.get(last)!, haveNodes: list.some((r) => r.nodes.length > 0) }
}

/** The agent running now: the first successor of the last finished agent that has not finished, else the first in order. */
export function runningAgent(order: string[], edges: { source: string; target: string }[], done: string[]): string | null {
  const open = (id: string) => order.includes(id) && !done.includes(id)
  const last = done[done.length - 1]
  const next = edges.find((e) => e.source === last && open(e.target))?.target
  return next ?? order.find(open) ?? null
}

export type AgentKind = 'llm' | 'tool' | 'code'
export const KIND_LABEL: Record<AgentKind, string> = { llm: 'uses a model', tool: 'calls a service', code: 'plain code' }

/** An agent that made model calls is an LLM, one that made other calls (http, tool) is a Tool, one with no calls is Code. */
export function kindsFromCalls(order: string[], views: CallsView[]): Record<string, AgentKind> {
  const out: Record<string, AgentKind> = Object.fromEntries(order.map((id) => [id, 'code' as AgentKind]))
  for (const v of views) {
    for (const s of v.steps) {
      if (!(s.node in out) || out[s.node] === 'llm') continue
      for (const c of s.calls) {
        if (c.llm) out[s.node] = 'llm'
        else if (out[s.node] === 'code') out[s.node] = 'tool'
      }
    }
  }
  return out
}

export const countCalls = (views: CallsView[]) => views.reduce((n, v) => n + v.steps.reduce((m, s) => m + s.calls.length, 0), 0)

/** A test id from a free-text name: lower case, dashes, at most 40 characters. */
export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)

/** An API error as a plain sentence plus what to do about it. */
/** `own`: the failing request went to Sherlock's own server, not to the user's app. */
export function plain(message: string, own = false): { what: string; fix: string } {
  const m = message
  if (/wrong X-Sherlock-Token|missing X-Sherlock-Token/i.test(m))
    return { what: 'Sherlock refused the change: this page holds an old key.', fix: 'The server was restarted after this page loaded. Reload the page and try again.' }
  if (/refused: (Host|Origin|cross-site)/i.test(m))
    return { what: 'Sherlock only accepts changes from the machine it runs on.', fix: 'Open the address that `sherlock ui` printed (it starts with http://127.0.0.1) instead of a network name or a forwarded address.' }
  if (/button is off|--project/i.test(m))
    return { what: 'Sherlock was started without a project, so it cannot run or save anything.', fix: 'Stop it, then run `sherlock ui` inside your project folder.' }
  if (/while a job runs|already running|job is running/i.test(m))
    return { what: 'Another job is still running.', fix: 'Wait for it to finish, then try again.' }
  if (/5 MB/i.test(m)) return { what: 'That file is too large (the limit is 5 MB).', fix: 'Split it into smaller files and add them one at a time.' }
  if (/inputs\.jsonl.*(missing|not found|no such)/i.test(m))
    return { what: 'There is no tests file yet.', fix: 'Go back to step 2 and add your test inputs.' }
  if (/Failed to fetch|NetworkError|Load failed|server stopped answering/i.test(m) || (own && /request failed/i.test(m)))
    return { what: "Sherlock's own server is not answering.", fix: 'Check the terminal where `sherlock ui` is running. Start it again if it stopped, then reload this page.' }
  if (/502|connection refused|ECONN|langgraph|upstream|timed out/i.test(m))
    return { what: 'Sherlock cannot reach your app.', fix: 'Start it with `langgraph dev` (or go back to step 1 and press "Start it for me"), then try again.' }
  return { what: m.charAt(0).toUpperCase() + m.slice(1), fix: 'Try again. If it keeps happening, look at the terminal where `sherlock ui` is running.' }
}

/** A rule in words: its `note`, else the rule itself. */
export const ruleText = (r: { type: string; value: string; note: string }) => r.note || `${r.type}: ${r.value}`

export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

/** The one-line progress of a test run: how many tests have finished, from its `test` events. */
export function runLine(events: RunEvent[]): string {
  const v = runView(events, events.length)
  const done = v.rows.filter((r) => r.state !== 'run').length
  return v.total ? `Running tests… ${done} of ${v.total}` : 'Running tests…'
}

/**
 * How the baseline step judges and what it offers. Tests that carry their own expected answer are judged by it;
 * otherwise `pick` (default: the rules when there are any) decides. Saving the answers is offered in every case but
 * the first, so it is never hidden behind the "Exact answer" tab.
 */
export function baselineMode(inputs: { tests?: number; with_expected?: number } | null | undefined, hasRules: boolean, pick: 'rules' | 'snap' | null) {
  const byExpected = (inputs?.tests ?? 0) > 0 && inputs?.with_expected === inputs?.tests
  const isRules = (pick ?? (hasRules ? 'rules' : 'snap')) === 'rules' && !byExpected
  return { byExpected, isRules, judged: isRules || byExpected, canSave: !byExpected }
}
