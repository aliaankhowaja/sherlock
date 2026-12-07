import { useState } from 'react'
import { useJson, type RulesView } from '../lib/api'
import { hl } from '../lib/hl'
import { Code } from '../shell/Code'
import { Crumbs, Page } from '../shell/Shell'
import { Async, CopyButton, Head, Teach } from './common'

type Rule = RulesView['rules'][number]
const raw = (r: Rule) => `{type: ${r.type}, value: ${JSON.stringify(r.value)}}`

/** The check file as it reads: one line per rule, the note as its comment. Rebuilt from `/api/rules`, which does not send the file. */
function fileText(v: RulesView): string {
  const w = Math.max(0, ...v.rules.map((r) => raw(r).length))
  const lines = v.rules.map((r) => `  - ${raw(r).padEnd(w)}  ${r.note ? `# ${r.note}` : ''}`.trimEnd())
  return `# ${v.file}\nassert:\n${lines.join('\n')}\noutput_key: ${v.output_key}\n`
}

export function RulesScreen() {
  const { data, error, loading } = useJson<RulesView>('/api/rules')
  const [view, setView] = useState<'rules' | 'file'>('rules')
  const cmd = data ? `sherlock check -c ${data.file} --output "<an answer to test>"` : ''
  // A project with no check file is a normal first-run state, not a failure.
  const none = error !== null && /no sherlock\.ya?ml|no check file|not found/i.test(error)
  return (
    <Page crumb={<Crumbs items={[{ label: 'Rules' }]} />}>
      <div className="page rules">
        <Head
          title="Rules"
          purpose="What counts as a right answer."
          right={data?.rules.length ? (
            <div className="seg" role="group" aria-label="View">
              <button aria-pressed={view === 'rules'} onClick={() => setView('rules')}>Rules</button>
              <button aria-pressed={view === 'file'} onClick={() => setView('file')}>{data.file}</button>
            </div>
          ) : null}
        />
        <div className="page-b">
          {none ? (
            <section className="card">
              <Teach title="No rules yet" cta={<CopyButton text="sherlock init" label="Copy sherlock init" />}>
                Rules live in <code className="mono">sherlock.yaml</code>. Each one says what a right answer contains, so Sherlock can judge every run the same way. <code className="mono">sherlock init</code> creates the file. ({error})
              </Teach>
            </section>
          ) : (
            <Async error={error} loading={loading}>
              {data ? (
                <div className="rules-grid">
                  <div>
                    {view === 'file' ? (
                      <div className="card flush"><Code className="yamlv" lang="yaml" code={fileText(data)} /></div>
                    ) : data.rules.length ? (
                      <div className="rule-list">
                        {data.rules.map((r, i) => (
                          <div className="rule" key={i}>
                            <span className="rn">{r.note || `${r.type} ${r.value}`}</span>
                            <code className="mono rc" dangerouslySetInnerHTML={{ __html: hl(raw(r), 'yaml') }} />
                          </div>
                        ))}
                      </div>
                    ) : (
                      <section className="card"><Teach title="The file has no rules">Add a line under <code className="mono">assert:</code> in <code className="mono">{data.file}</code>.</Teach></section>
                    )}
                    <p className="dim small pad0">Each rule is checked against the answer the team writes to <code className="mono">{data.output_key}</code>. Every run is scored the same way.</p>
                  </div>
                  <section className="card">
                    <h2>Check an answer yourself</h2>
                    <p className="muted small" style={{ margin: '0 0 10px' }}>Paste any answer into this command to see which rules it passes. It runs on your machine, offline.</p>
                    <div className="cmdbox">
                      <Code className="mono" lang="shell" code={cmd} />
                      <CopyButton text={cmd} />
                    </div>
                    <dl className="kv" style={{ marginTop: 16 }}>
                      <dt>File</dt><dd>{data.file}</dd>
                      <dt>Output key</dt><dd>{data.output_key}</dd>
                      <dt>Rules</dt><dd>{data.rules.length}</dd>
                    </dl>
                  </section>
                </div>
              ) : null}
            </Async>
          )}
        </div>
      </div>
    </Page>
  )
}
