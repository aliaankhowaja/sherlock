import { useJson, type CallsView, type Diagnosis, type RunRow, type TrialRow } from '../lib/api'
import type { GraphView, StepsView } from '../lib/model'
import { useTeam } from '../lib/team'
import { useTests, type TestRow } from '../pipeline/tests'
import { verdictOf } from './status'

const enc = encodeURIComponent

/** Everything the run screen shows, loaded from the API. Each part has its own `error`, so one failure never blanks the screen. */
export function useRun(id: string) {
  const { team } = useTeam()
  const t = useTests(team?.assistant_id)
  const diag = useJson<Diagnosis>(`/api/diagnoses/${enc(id)}`)
  const diagnosed = diag.data !== null
  // A missing diagnosis is an answer ("not diagnosed yet"), not a failure.
  const diagError = diag.error && !/no diagnosis/i.test(diag.error) ? diag.error : null
  const test: TestRow | null = t.tests?.find((x) => x.runs.some((r) => r.thread_id === id)) ?? null
  const row: RunRow | null = test?.runs.find((r) => r.thread_id === id) ?? null
  const good = diag.data?.artifact.known_good_source?.thread_id ?? (row?.outcome === 'pass' ? null : test?.good?.thread_id) ?? null
  const assistant = row?.assistant_id ?? team?.assistant_id
  const graph = useJson<GraphView>(assistant ? `/api/teams/${enc(assistant)}/graph` : null)
  const steps = useJson<StepsView>(`/api/runs/${enc(id)}/steps`)
  const goodSteps = useJson<StepsView>(good ? `/api/runs/${enc(good)}/steps` : null)
  const calls = useJson<CallsView>(`/api/runs/${enc(id)}/calls${good ? `?against=${enc(good)}` : ''}`)
  const goodCalls = useJson<CallsView>(good ? `/api/runs/${enc(good)}/calls` : null)
  const trials = useJson<TrialRow[]>(diagnosed ? `/api/diagnoses/${enc(id)}/trials` : null)
  const reload = () => {
    t.reload()
    diag.reload()
    trials.reload()
  }
  return {
    row, test, good, graph, steps, goodSteps, calls, goodCalls, trials,
    diagnosis: diag.data,
    verdict: verdictOf(diag.data),
    diagError,
    tests: t,
    loading: diag.loading || t.loading || steps.loading,
    reload,
  }
}
