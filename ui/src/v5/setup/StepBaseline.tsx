import { useState } from 'react'
import { errorText, postJson, useJson, type ProjectInfo, type RulesView } from '../lib/api'
import { Frame } from './Frame'
import { ErrorNote, Note, SIcon } from './parts'
import { plural, ruleText } from './logic'
import { markWelcomed } from './welcomed'
import type { AppGraph } from './appgraph'
import type { Finished } from './SetupScreen'

const FEW = 3
const text = (o: unknown) => (typeof o === 'string' ? o : o == null ? '' : JSON.stringify(o, null, 2))

export function StepBaseline({ dir, step, project, fin, ag, back }: { dir: number; step: number; project: ProjectInfo; fin: Finished | null; ag: AppGraph; back: () => void }) {
  const rules = useJson<RulesView>('/api/rules') // an error here just means there is no sherlock.yaml
  const [pick, setPick] = useState<'rules' | 'snap' | null>(null)
  const [all, setAll] = useState(false)
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [full, setFull] = useState<Record<string, boolean>>({})
  const [rulesOpen, setRulesOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState<number | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const frame = { dir, step, back, primary: { label: 'Open the pipeline', to: '/', arrow: true, onClick: markWelcomed } }

  if (!fin) {
    return (
      <Frame {...frame} title="No results to look at yet." primary={undefined}>
        <div className="narrow"><Note icon="alert" tone="warn"><p>Run your tests first (step 3), then come back here.</p></Note></div>
      </Frame>
    )
  }
  if (rules.loading) return <Frame {...frame} title="Your baseline." primary={undefined}><p className="u-sub" aria-busy="true">Reading your rules...</p></Frame>

  const list = rules.data?.rules ?? []
  const can = list.length > 0
  const mode = pick ?? (can ? 'rules' : 'snap')
  // Every test carries its own expected answer, and that answer is what judged it: the rules are not used.
  const byExpected = (project.inputs?.tests ?? 0) > 0 && project.inputs?.with_expected === project.inputs?.tests
  const isRules = mode === 'rules' && !byExpected
  const judged = isRules || byExpected
  const rows = fin.result.results
  const n = rows.length
  const pass = rows.filter((r) => r.outcome === 'pass').length
  const unchecked = rows.every((r) => r.outcome === 'unchecked')
  const shown = all ? rows : rows.slice(0, FEW)
  const key = rules.data?.output_key ?? project.check?.output_key ?? 'final_output'
  const llm = ag.agents.filter((a) => fin.kinds[a.id] === 'llm').map((a) => a.name)

  const save = async () => {
    setSaving(true)
    setErr(null)
    try {
      const r = await postJson<{ accepted?: { accepted?: unknown[] } }>('/api/tests/accept', {}) // an empty body is rejected, `{}` means all tests
      setSaved(r.accepted?.accepted?.length ?? n)
    } catch (e) {
      setErr(errorText(e))
    } finally {
      setSaving(false)
    }
  }

  const head = byExpected ? (unchecked ? `${plural(n, 'test')} ran.` : `${pass} of ${n} tests match their expected answer.`)
    : isRules ? (unchecked ? `${plural(n, 'test')} ran.` : `${pass} of ${n} tests pass your rules.`)
    : saved !== null ? `${plural(saved, 'answer')} saved as your baseline.` : `Save these ${plural(n, 'answer')} as your baseline?`
  const sub = byExpected
    ? <>Each test in <code>{project.inputs?.path?.split('/').slice(-2).join('/')}</code> has the exact <code>{key}</code> it should give.</>
    : isRules
    ? <>Sherlock checks one value, <code>{key}</code>, against the rules in <code>{rules.data?.file}</code>.</>
    : <>Sherlock saves the exact <code>{key}</code> of each test. When a later run gives a different one, it asks you which is right.</>

  return (
    <Frame {...frame} title={head} sub={sub}>
      {!byExpected && <div className="su-seg" role="group" aria-label="How Sherlock judges answers">
        <button type="button" aria-pressed={isRules} disabled={!can} title={can ? undefined : 'No sherlock.yaml with rules in this project'} onClick={() => { setPick('rules'); setAll(false) }}>
          Rules{can && <span className="su-rec">{list.length} in {rules.data?.file}</span>}
        </button>
        <button type="button" aria-pressed={!isRules} onClick={() => { setPick('snap'); setAll(false) }}>Exact answer (snapshot)</button>
      </div>}

      {isRules && (
        <>
          <div className="rline">
            <span className="rok"><SIcon name="check" size="sm" />{plural(list.length, 'rule')} from <code>{rules.data?.file}</code></span> ·{' '}
            <button className="lnk" type="button" aria-expanded={rulesOpen} onClick={() => setRulesOpen(!rulesOpen)}>{rulesOpen ? 'Hide rules' : 'Show rules'}<SIcon name="down" size="sm" /></button>
          </div>
          {rulesOpen && (
            <div className="rbox">
              <ul className="rules" aria-label={`Rules from ${rules.data?.file}`}>
                {list.map((r, i) => <li key={i}><SIcon name="check" size="xs" /><span>{ruleText(r)}</span></li>)}
              </ul>
            </div>
          )}
          {unchecked && <Note icon="alert" tone="warn"><p>These runs were not checked against your rules. Run them again (step 3) to see how they score.</p></Note>}
        </>
      )}
      {!judged && (
        <>
          {llm.length > 0 && (
            <Note icon="alert" tone="warn">
              <p>
                {llm.length === 1 ? `${llm[0]} uses a model` : `${llm.slice(0, -1).join(', ')} and ${llm.at(-1)} use a model`}, so an exact match will fail whenever the model rewords.{' '}
                {can ? 'Use rules for answers like this.' : 'Rules in a sherlock.yaml are steadier for answers like this.'}
              </p>
            </Note>
          )}
          <div className="su-save">
            {saved === null
              ? <button className="btn primary u-big" type="button" disabled={saving} onClick={save}>{saving ? 'Saving...' : `Save these ${plural(n, 'answer')} as my baseline`}</button>
              : <p className="u-small okc" role="status"><SIcon name="check" size="sm" /> Saved to <code>tests/inputs.jsonl</code> as the expected answers.</p>}
          </div>
        </>
      )}
      {err && <div className="narrow u-above"><ErrorNote error={err} /></div>}

      <ul className={`bl ${all ? 'scroll' : ''}`}>
        {shown.map((r) => {
          const ok = r.outcome === 'pass'
          const bad = r.outcome === 'fail' || r.outcome === 'error'
          const lines = text(r.output).split('\n')
          const more = lines.length > 3
          return (
            <li className="jr" key={r.id}>
              <div className="jh pass">
                <span className={`jn ${judged && ok ? 'jok' : ''}`}>
                  {judged && ok && <SIcon name="check" size="sm" />}
                  <b className="bn">{r.id}</b>
                  {judged && bad && <span className="jbad">{r.outcome === 'error' ? 'did not run' : byExpected ? 'differs from its expected answer' : 'does not pass your rules'}</span>}
                  {!judged && <span className="jsn">{saved === null ? 'will be saved as the right answer' : 'saved as the right answer'}</span>}
                </span>
                <span className="ba">
                  <button className="btn sm ghost tg" type="button" aria-expanded={!!open[r.id]} onClick={() => setOpen({ ...open, [r.id]: !open[r.id] })}>
                    {open[r.id] ? 'Hide answer' : 'Show answer'}<SIcon name="down" size="sm" />
                  </button>
                </span>
              </div>
              {open[r.id] && (
                <div className="jb">
                  {r.output == null ? <p className="u-small">This test gave no answer.</p> : <pre className="jo">{(full[r.id] ? lines : lines.slice(0, 3)).join('\n')}{full[r.id] || !more ? '' : '\n...'}</pre>}
                  {more && <button className="lnk" type="button" onClick={() => setFull({ ...full, [r.id]: !full[r.id] })}>{full[r.id] ? 'show less' : 'show full answer'}</button>}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {n > FEW && <button className="showall" type="button" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${n}`}</button>}
    </Frame>
  )
}
