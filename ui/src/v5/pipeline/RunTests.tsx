import { useEffect, useState } from 'react'
import { api, errorText } from '../lib/api'
import { useJob } from '../lib/jobs'
import { Icon } from '../shell/Icon'
import { plain, runLine } from '../setup/logic'

/** "Run tests": starts the tests as a job (`POST /api/tests/run`), shows their progress, then calls `onDone`. */
export function RunTests({ graph, onDone }: { graph: string; onDone: () => void }) {
  const [id, setId] = useState<number | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const { job, error } = useJob(id)
  const running = id !== null && !error && (!job || job.state === 'running')
  const finished = job?.state
  useEffect(() => {
    if (finished && finished !== 'running') onDone()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per finished job, not on every new onDone
  }, [finished, id])
  const go = () => {
    setErr(null)
    setId(null)
    api.testsRun(graph).then(setId, (e) => setErr(plain(errorText(e), true).what))
  }
  const problem = err ?? error ?? (job?.state === 'failed' ? (job.error ?? 'The run stopped.') : null)
  if (running) return <span className="dim"><span className="spin" /> {runLine(job?.events ?? [])}</span>
  return (
    <>
      {problem ? <span role="alert" className="dim" style={{ color: 'var(--cause)' }}>{problem}</span> : null}
      <button className="btn sm" onClick={go}><Icon name="play" size="xs" />Run tests</button>
    </>
  )
}
