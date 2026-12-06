import { useMemo } from 'react'
import { useJson, type CallsView } from './api'
import type { Kind } from './model'

export type NodeKind = 'llm' | 'tool' | 'code'

/** What each agent really is, read from the calls a run recorded: model call -> llm, http/tool call -> tool, no calls -> code. */
export function kindsFromCalls(view: CallsView): Record<string, NodeKind> {
  const out: Record<string, NodeKind> = {}
  for (const id of Object.keys(view.nodes)) out[id] = 'code'
  for (const s of view.steps) {
    const hasLlm = s.calls.some((c) => c.llm || c.kind === 'llm' || c.kind === 'model')
    if (hasLlm) out[s.node] = 'llm'
    else if (s.calls.length && out[s.node] !== 'llm') out[s.node] = 'tool'
  }
  return out
}

/** `{node: kind}` for one run. Empty until a run is given and loaded: before any run, kinds are unknown. */
export function useKinds(threadId: string | null | undefined): Record<string, NodeKind> {
  const { data } = useJson<CallsView>(threadId ? `/api/runs/${encodeURIComponent(threadId)}/calls` : null)
  return useMemo(() => (data ? kindsFromCalls(data) : {}), [data])
}

/** Canvas kind for a node: the recorded one when known, else null (the canvas then says nothing certain). */
export const canvasKind = (kinds: Record<string, NodeKind>, id: string): Kind =>
  kinds[id] === 'llm' ? 'llm' : kinds[id] === 'tool' ? 'tool' : kinds[id] === 'code' ? 'deterministic' : null
