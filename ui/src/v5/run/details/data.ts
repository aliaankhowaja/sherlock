// Run data shared by the drawer and the dock: both runs' steps, aligned node by node.
import { useMemo } from 'react'
import { useJson } from '../../lib/api'
import type { CallsStep, CallsView } from '../../lib/api'
import { alignSteps } from '../../lib/diff'
import type { RunStep, StepsView } from '../../lib/model'

export const enc = encodeURIComponent

/** The run input is not an agent. */
export const real = (steps: RunStep[]) => steps.filter((s) => s.node !== '__start__' && s.step >= 0)

export function useRunPair(runId: string, goodRunId?: string | null) {
  const mine = useJson<StepsView>(`/api/runs/${enc(runId)}/steps`)
  const good = useJson<StepsView>(goodRunId ? `/api/runs/${enc(goodRunId)}/steps` : null)
  const pairs = useMemo(() => (mine.data ? alignSteps(real(mine.data.steps), real(good.data?.steps ?? [])) : []), [mine.data, good.data])
  return { mine, good, pairs, loading: mine.loading || good.loading }
}

/** The calls step that belongs to a `/steps` row: same node, `checkpoint_step == step`. */
export const callsFor = (view: CallsView | null, s: RunStep | undefined): CallsStep | undefined =>
  s ? view?.steps.find((c) => c.node === s.node && c.checkpoint_step === s.step) : undefined
