import { useRef, useState, type DragEvent, type FormEvent } from 'react'
import { api, errorText, useJson, type ProjectInfo, type RunRow } from '../lib/api'
import { hl } from '../lib/hl'
import { Frame } from './Frame'
import { Cmd, ErrorNote, Note, SIcon, Snip } from './parts'
import { ImportError, importTests } from './importer'
import { plural, slug } from './logic'
import type { AppGraph } from './appgraph'

type Mode = 'file' | 'type' | 'pytest'
type Adding = null | 'replace' | 'append'
const MODES: [Mode, string, boolean?][] = [['file', 'Import a file', true], ['type', 'Type one'], ['pytest', 'Use my pytest tests']]

/** A JSON text box coloured with `hl`: the coloured copy sits under a transparent textarea. */
function JsonEditor({ id, value, onChange, placeholder }: { id: string; value: string; onChange: (v: string) => void; placeholder: string }) {
  const pre = useRef<HTMLPreElement>(null)
  return (
    <div className="ed">
      <pre ref={pre} className="ed-hl" aria-hidden="true" dangerouslySetInnerHTML={{ __html: hl(value, 'json') + '\n' }} />
      <textarea
        id={id}
        value={value}
        rows={7}
        spellCheck={false}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        onScroll={(e) => {
          if (pre.current) {
            pre.current.scrollTop = e.currentTarget.scrollTop
            pre.current.scrollLeft = e.currentTarget.scrollLeft
          }
        }}
      />
    </div>
  )
}

export function StepInputs({ dir, step, project, reloadProject, graph, ag, back, next }: {
  dir: number
  step: number
  project: ProjectInfo
  reloadProject: () => void
  graph: string
  ag: AppGraph
  back: () => void
  next: () => void
}) {
  const inputs = project.inputs
  const n = inputs?.tests ?? 0
  const has = !!inputs?.present && n > 0
  const [adding, setAdding] = useState<Adding>(null)
  const [mode, setMode] = useState<Mode>('file')
  const [busy, setBusy] = useState(false)
  const [over, setOver] = useState(false)
  const [fail, setFail] = useState<ImportError | Error | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [text, setText] = useState('')
  const [formErr, setFormErr] = useState('')
  const [baseline] = useState(project.latest_session?.id ?? null)
  const file = useRef<HTMLInputElement>(null)

  // One real input of this graph (from a run it already made) shows what a test looks like.
  const sample = useJson<RunRow[]>(ag.team ? `/api/runs/summary?assistant_id=${encodeURIComponent(ag.team.assistant_id)}&limit=1` : null)
  const example = sample.data?.[0]?.input ?? null
  const exampleText = example ? JSON.stringify(example) : '{ ... }'
  const exampleLine = `{"id": "my-first-test", "input": ${exampleText}}`

  const showCard = has && adding === null
  const rel = (inputs?.path ?? 'tests/inputs.jsonl').replace(`${project.dir}/`, '')

  const run = async (format: 'jsonl' | 'csv', body: string) => {
    setBusy(true)
    setFail(null)
    setDone(null)
    try {
      const r = await importTests({ format, text: body, replace: adding === 'replace' })
      setDone(`Added ${plural(r.added, 'test')}.`)
      setAdding(null)
      setName('')
      setText('')
      reloadProject()
    } catch (e) {
      setFail(e instanceof Error ? e : new Error(errorText(e)))
    } finally {
      setBusy(false)
    }
  }
  const remove = async (id: string) => {
    setBusy(true)
    setFail(null)
    try {
      await api.testsRemove([id])
      setDone(`Removed ${id}.`)
      reloadProject()
    } catch (e) {
      setFail(new Error(errorText(e)))
    } finally {
      setBusy(false)
    }
  }
  const read = (f: File) => f.text().then((t) => run(/\.csv$/i.test(f.name) ? 'csv' : 'jsonl', t), (e) => setFail(new Error(errorText(e))))
  const drop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    if (e.dataTransfer.files[0]) void read(e.dataTransfer.files[0])
  }
  const add = (e: FormEvent) => {
    e.preventDefault()
    let input: unknown
    try {
      input = JSON.parse(text)
    } catch (err) {
      return setFormErr(`That is not valid JSON: ${errorText(err)}`)
    }
    if (!input || typeof input !== 'object' || Array.isArray(input)) return setFormErr('The input must be a JSON object, like {"key": "value"}.')
    setFormErr('')
    void run('jsonl', JSON.stringify({ id: slug(name) || `test-${n + 1}`, input }))
  }
  const pick = (m: Mode) => {
    setMode(m)
    setFail(null)
    setFormErr('')
  }

  const pytestNew = project.latest_session?.id !== baseline
  let primary, hint
  if (!showCard && mode === 'pytest') {
    primary = pytestNew ? { label: 'Open the pipeline', to: '/' } : { label: 'Check again', onClick: reloadProject }
    hint = pytestNew ? 'Sherlock recorded your tests.' : 'Run sherlock test, then check again.'
  } else {
    primary = { label: 'Continue', onClick: next, disabled: !has, arrow: true }
    hint = has ? `${plural(n, 'test')} ready` : mode === 'file' ? 'Add a file to continue.' : 'Add at least one test to continue.'
  }

  const body = (
    <>
      {showCard && (
        <div className="narrow2">
          {done && <p className="u-small okc" role="status">{done}</p>}
          <div className="fsum">
            <SIcon name="file" />
            <span className="u-fn">{rel}</span>
            <span className="dotsep">·</span>
            <b>{plural(n, 'test')}</b>
            {!!inputs?.with_expected && <><span className="dotsep">·</span><span>{inputs.with_expected} with an expected answer</span></>}
            <span className="sp" />
            <button className="btn sm ghost" type="button" onClick={() => setAdding('replace')}>Replace</button>
            <button className="btn sm ghost" type="button" onClick={() => setAdding('append')}>Add more</button>
          </div>
          <details className="pd">
            <summary>Show each test<SIcon name="down" size="sm" /></summary>
            <div style={{ maxHeight: 260, overflowY: 'auto' }}>
              {(inputs?.ids ?? []).map((id) => (
                <div key={id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '2px 0' }}>
                  <span className="mono">{id}</span>
                  <button className="btn sm ghost" type="button" disabled={busy} aria-label={`Remove ${id}`} onClick={() => void remove(id)}>Remove</button>
                </div>
              ))}
            </div>
          </details>
          {fail && <ErrorNote error={fail.message} />}
          <p className="u-small u-above">Next, Sherlock runs each of these once and records what your app does.</p>
        </div>
      )}
      {!showCard && (
        <>
          <div className="su-seg" role="group" aria-label="How to add test inputs">
            {MODES.map(([k, t, rec]) => (
              <button key={k} type="button" aria-pressed={mode === k} onClick={() => pick(k)}>
                {t}{rec && <span className="su-rec">Recommended</span>}
              </button>
            ))}
          </div>
          {has && mode !== 'pytest' && (
            <p className="u-small u-above">
              {adding === 'replace' ? <>Importing replaces the {plural(n, 'test')} in <code>{rel}</code>.</> : <>New tests are added to the {plural(n, 'test')} in <code>{rel}</code>.</>}{' '}
              <button className="lnk" type="button" onClick={() => setAdding(null)}>Cancel</button>
            </p>
          )}
          {fail && (
            <div className="narrow2 u-above">
              {fail instanceof ImportError && fail.lines.length > 0 ? (
                <>
                  {fail.lines.slice(0, 5).map((l) => (
                    <div className="skip" key={l.line}><SIcon name="alert" size="sm" /><span>Line {l.line}: {l.message}</span></div>
                  ))}
                  {fail.lines.length > 5 && <div className="skip tiny">and {fail.lines.length - 5} more</div>}
                  <p className="u-small u-above">Nothing was saved. Fix these lines and import the file again.</p>
                </>
              ) : (
                <ErrorNote error={fail.message} />
              )}
            </div>
          )}
          <div className="narrow2">
            {mode === 'file' && (
              <div className={`dz ${over ? 'over' : ''}`} aria-label="Drop zone for a test inputs file" onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={drop}>
                <span className="ub"><SIcon name="upload" /></span>
                <h2>Drop a <code>.jsonl</code> or <code>.csv</code> file here</h2>
                <p className="u-small">
                  JSONL: one test per line, like the example. CSV: the first row names the columns; <code>id</code> and <code>expected</code> are optional, every other column becomes part of the input.
                </p>
                <pre className="snip ex" aria-label="Example row" dangerouslySetInnerHTML={{ __html: hl(exampleLine, 'json') }} />
                <div className="dza">
                  <input ref={file} type="file" accept=".jsonl,.json,.csv,.txt" hidden onChange={(e) => { if (e.target.files?.[0]) void read(e.target.files[0]); e.target.value = '' }} />
                  <button className="btn primary" type="button" disabled={busy} onClick={() => file.current?.click()}><SIcon name="upload" />{busy ? 'Importing...' : 'Choose a file'}</button>
                </div>
              </div>
            )}
            {mode === 'type' && (
              <form className="u-card form" onSubmit={add} noValidate>
                <h2>One test</h2>
                <div className="fld">
                  <label htmlFor="f-name">Test name <span className="tiny">(optional)</span></label>
                  <input id="f-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. ayesha-ai-databases" autoComplete="off" />
                </div>
                <div className="fld">
                  <label htmlFor="f-input">What your graph starts with <span className="tiny">(JSON)</span></label>
                  <JsonEditor id="f-input" value={text} onChange={setText} placeholder={example ? JSON.stringify(example, null, 2) : '{\n  "your_key": "your value"\n}'} />
                </div>
                <p className="u-small u-badtext" role="alert">{formErr}</p>
                <div className="u-row">
                  <button className="btn" type="submit" disabled={busy}><SIcon name="plus" />{busy ? 'Adding...' : 'Add this test'}</button>
                  <span className="tiny">Sherlock does not know your graph's input fields, so this is plain JSON.</span>
                </div>
              </form>
            )}
            {mode === 'pytest' && (
              <div className="s2c">
                <div className="stack">
                  <h2>Run your tests through Sherlock</h2>
                  <Cmd text="sherlock test" />
                  <Note>
                    <p>Your tests must send their inputs to the app server. Calls to <code>graph.invoke()</code> inside pytest can be recorded, but Sherlock can't diagnose them.</p>
                  </Note>
                  <p className="u-small">When Sherlock sees a new test session here, the button below becomes "Open the pipeline".</p>
                </div>
                <div className="stack">
                  <h2>A test that talks to the server</h2>
                  <Snip lang="python" label="Example pytest test" code={pytestSnippet(ag.url ?? 'http://127.0.0.1:2024', graph, example)} />
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </>
  )

  return (
    <Frame dir={dir} step={step} title="Add test inputs." sub="A test input is one request your app should handle, like a customer asking for a quote." back={back} primary={primary} hint={hint}>
      {body}
    </Frame>
  )
}

function pytestSnippet(url: string, graph: string, example: unknown): string {
  const raw = example ? JSON.stringify(example, null, 4).replace(/\n/g, '\n        ') : null
  const input = raw && !/\b(true|false|null)\b/.test(raw) ? raw : '{...}' // JSON booleans are not Python
  return `from langgraph_sdk import get_client

client = get_client(url="${url}")

async def test_my_case():
    # a real thread, so Sherlock can replay it later
    thread = await client.threads.create(
        metadata={"sherlock_test": "my-case"},
    )
    result = await client.runs.wait(
        thread["thread_id"], "${graph}",
        input=${input},
    )
    assert result  # replace with your own check`
}
