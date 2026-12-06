import { useEffect, useState } from 'react'
import { api, errorText } from './api'
import type { Job } from './model'

/** Poll a job (diagnose or test run) about once a second until it stops running. */
export function useJob(id: number | null) {
  const [state, setState] = useState<{ id: number; job: Job | null; error: string | null } | null>(null)
  useEffect(() => {
    if (id === null) return
    let stop = false
    let t = 0
    const tick = () =>
      api
        .job(id)
        .then((job) => {
          if (stop) return
          setState({ id, job, error: null })
          if (job.state === 'running') t = window.setTimeout(tick, 1000)
        })
        .catch((e) => {
          if (stop) return
          setState((s) => ({ id, job: s?.id === id ? s.job : null, error: `The server stopped answering: ${errorText(e)}` }))
        })
    void tick()
    return () => {
      stop = true
      window.clearTimeout(t)
    }
  }, [id])
  const fresh = state && state.id === id ? state : null
  return { job: fresh?.job ?? null, error: fresh?.error ?? null }
}
