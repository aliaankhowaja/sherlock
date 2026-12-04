import { useState } from 'react'
import { short, upstream, useJson, type Diagnosis, type DiagnosisList, type Info, type Team } from './api'
import Diagnose from './Diagnose'
import { Glyph } from './Kv'
import type { Job } from './model'
import { useJob } from './jobs'
import Pick from './Pick'
import Replay from './Replay'
import { runPath } from './route'
import Verdict from './Verdict'
import Welcome from './Welcome'

type Step = 1 | 2 | 3 | 4
const STEPS: { n: Step; label: string }[] = [
  { n: 1, label: 'Pick runs' },
  { n: 2, label: 'Pipeline & replay' },
  { n: 3, label: 'Diagnose' },
  { n: 4, label: 'Verdict' },
]

/** The guided flow: pick, watch, diagnose, read. `/runs/:id` opens straight on the verdict. */
export default function Flow({ initialRun }: { initialRun: string | null }) {
  const info = useJson<Info>('/api/info')
  const teams = useJson<Team[]>('/api/teams')
  const diags = useJson<DiagnosisList>('/api/diagnoses')
  const jobs = useJson<Job[]>('/api/jobs')
  const [pick, setPick] = useState<{ team?: string; failed?: string; good?: string }>({})
  const [step, setStepRaw] = useState<Step>(initialRun ? 4 : 1)
  const [jobId, setJobId] = useState<number | null>(null)
  const [started, setStarted] = useState(false)
  const focus = pick.failed ?? initialRun
  const opened = useJson<Diagnosis>(focus ? `/api/diagnoses/${encodeURIComponent(focus)}` : null)
  const landing = step === 1 && !started && !initialRun && !pick.failed
  const graphId = opened.data?.summary.graph_id
  const team = pick.team ?? teams.data?.find((t) => t.graph_id === graphId)?.assistant_id ?? ''
  const failed = focus ?? ''
  const good = pick.good || opened.data?.artifact.known_good_source?.thread_id || ''
  const pastJob = jobs.data?.find((j) => j.failed === failed)?.id ?? null
  const { job, error: jobError } = useJob(jobId ?? pastJob)
  const diagnosed = new Set((diags.data?.diagnoses ?? []).map((d) => d.thread_id))

  const setStep = (n: Step, thread = failed) => {
    window.history.replaceState(null, '', n === 4 && thread ? runPath(thread) : '/')
    if (n === 4) diags.reload()
    setStepRaw(n)
  }
  const reachable = (n: Step) => n === 1 || ((n === 2 || n === 4) && !!failed) || (n === 3 && !!failed && !!good)
  const openRun = (id: string, n: Step) => {
    const summary = diags.data?.diagnoses.find((d) => d.thread_id === id)
    const teamId = teams.data?.find((t) => t.graph_id === summary?.graph_id)?.assistant_id
    setPick({ team: teamId, failed: id })
    setJobId(null)
    setStarted(true)
    setStep(n, id)
  }

  const next = (): string => {
    if (info.error) return `Server down (${info.error}).`
    const lab = teams.error ? upstream(teams.error) : null
    switch (step) {
      case 1:
        if (landing && diags.loading) return 'Reading saved verdicts.'
        if (landing && diags.error) return `Diagnoses unreadable (${diags.error}).`
        if (landing && (diags.data?.diagnoses.length ?? 0) === 0) return lab ?? 'No verdict on this server.'
        if (landing && lab) return 'Verdict on disk. Lab is down, so runs cannot be listed.'
        if (landing) return 'Verdict on disk.'
        if (lab) return lab
        if (!team) return 'No team picked.'
        if (!failed) return 'No failed run picked.'
        if (!good) return 'No known-good run picked.'
        return 'Both runs picked.'
      case 2:
        return `Run ${short(failed)}${good ? ` · known-good ${short(good)}` : ''}`
      case 3:
        if (!job) return `Failed ${short(failed)} · known-good ${short(good)}`
        if (job.state === 'running') return `Running · ${job.events.filter((e) => e.event === 'trial').length} trials done`
        if (job.state === 'failed') return job.error ?? 'Diagnosis stopped.'
        return 'Diagnosis finished.'
      case 4:
        return 'Verdict'
    }
  }

  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href="/" onClick={(e) => { e.preventDefault(); setPick({}); setJobId(null); setStarted(false); setStep(1) }}>
          SHERLOCK<span>fault isolation bench</span>
        </a>
        <ol className="stepper">
          {STEPS.map((s) => (
            <li key={s.n} className={s.n === step ? 'is-now' : s.n < step ? 'is-done' : ''}>
              <button type="button" disabled={!reachable(s.n)} title={s.n === 3 && failed && !good ? 'Pick a known-good run before diagnose' : undefined} aria-current={s.n === step ? 'step' : undefined} onClick={() => setStep(s.n)}>
                <span className="step-n">{s.n < step ? <Glyph name="check" /> : s.n}</span>
                {s.label}
              </button>
            </li>
          ))}
        </ol>
        <a className="advanced" href="/explore">Advanced</a>
      </header>
      <p className="nextline" role="status"><span>Next</span>{next()}</p>
      <main className="main" key={landing ? 'land' : step}>
        {landing && (
          <Welcome
            diagnoses={diags.data?.diagnoses ?? []}
            loading={diags.loading}
            error={diags.error}
            teamsError={teams.error}
            onStart={() => setStarted(true)}
            onReplay={(id) => openRun(id, 2)}
            onDiagnose={(id) => openRun(id, 3)}
            onVerdict={(id) => openRun(id, 4)}
          />
        )}
        {step === 1 && !landing && (
          <Pick
            teams={teams.data ?? []}
            teamsLoading={teams.loading}
            teamsError={teams.error}
            diagnoses={diags.data?.diagnoses ?? []}
            team={team}
            failed={failed}
            good={good}
            onTeam={(id) => setPick({ team: id, failed: '', good: '' })}
            onFailed={(id, g) => setPick({ team, failed: id, good: g ?? (good === id ? '' : good) })}
            onGood={(id) => setPick({ team, failed, good: id })}
            onNext={() => setStep(2)}
          />
        )}
        {step === 2 && <Replay team={team} failed={failed} good={good} onNext={() => setStep(3)} onPick={() => setStep(1)} />}
        {step === 3 && (
          <Diagnose info={info.data} infoError={info.error} team={team} failed={failed} good={good} job={job} jobError={jobError} diagnosed={diagnosed.has(failed)}
            onJob={(id) => { setJobId(id); info.reload() }} onPick={() => setStep(1)} onVerdict={() => setStep(4)} />
        )}
        {step === 4 && <Verdict key={`${failed}-${job?.id ?? 0}-${job?.state}`} failed={failed} onDiagnose={() => setStep(3)} onReplay={() => setStep(2)} />}
      </main>
    </div>
  )
}
