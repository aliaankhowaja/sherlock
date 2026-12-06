import { useEffect, useMemo, useState } from 'react'
import { api, errorText, useJson, type AppState, type Team } from '../lib/api'
import { humanize } from '../lib/format'
import type { GraphView } from '../lib/model'

/** The user's app as far as Sherlock can see it: running or not, and, once it runs, the real graph of one of its graphs. */
export function useAppGraph(graphName: string | null, watch: boolean) {
  const app = useJson<AppState>('/api/app')
  const [pending, setPending] = useState(false)
  const [tried, setTried] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)
  const state = app.data?.state
  const up = state === 'running'
  const booting = pending || state === 'starting'

  // Poll while the app is down: it may be started in a terminal, or by the button.
  const { reload } = app
  useEffect(() => {
    if (!watch || up) return
    const t = window.setInterval(reload, booting ? 1500 : 3000)
    return () => window.clearInterval(t)
  }, [watch, up, booting, reload])

  const teams = useJson<Team[]>(up ? '/api/teams' : null)
  const team = teams.data?.find((t) => t.graph_id === graphName) ?? null
  const view = useJson<GraphView>(team ? `/api/teams/${encodeURIComponent(team.assistant_id)}/graph` : null)

  const agents = useMemo(
    () => (view.data?.nodes ?? []).filter((n) => n.role === 'node').sort((a, b) => a.layer - b.layer || a.row - b.row).map((n) => ({ id: n.id, name: humanize(n.id) })),
    [view.data],
  )

  const start = async () => {
    setPending(true)
    setTried(true)
    setStartError(null)
    try {
      await api.appStart()
      reload()
    } catch (e) {
      setStartError(errorText(e))
    } finally {
      setPending(false)
    }
  }

  return {
    up,
    booting,
    /** We pressed Start and the app is stopped again: it died while starting. */
    died: tried && !booting && !up && state === 'stopped',
    appError: app.error,
    startError,
    start,
    url: app.data?.url ?? null,
    team,
    teamsError: teams.error,
    /** Up, but the server serves no graph of that name. */
    missing: up && !!teams.data && !!graphName && !team,
    graphError: view.error,
    agents,
    edges: view.data?.edges ?? [],
    reload,
  }
}
export type AppGraph = ReturnType<typeof useAppGraph>
