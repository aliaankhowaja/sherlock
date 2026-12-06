import type { ProjectInfo } from '../lib/api'
import { Frame } from './Frame'
import { Cmd, ErrorNote, Note, SIcon, Snip } from './parts'
import { plural } from './logic'
import { SetupGraph } from './SetupGraph'
import type { AppGraph } from './appgraph'

const LG_JSON = '{\n  "dependencies": ["."],\n  "graphs": { "my_graph": "./my_app/graph.py:graph" }\n}'

export function StepFind({ dir, step, project, reloadProject, graphs, graph, setPicked, ag, next }: {
  dir: number
  step: number
  project: ProjectInfo
  reloadProject: () => void
  graphs: NonNullable<ProjectInfo['graphs']>
  graph: string | null
  setPicked: (g: string) => void
  ag: AppGraph
  next: () => void
}) {
  const lg = project.langgraph_json
  const frame = { dir, step }

  if (!lg?.found || lg.error || graphs.length === 0) {
    const unreadable = lg?.found && lg.error
    return (
      <Frame {...frame} title={unreadable ? "We can't read your langgraph.json." : "We couldn't find your app."} primary={{ label: 'Check again', onClick: reloadProject }}>
        <div className="narrow">
          <p className="u-sub">
            {unreadable
              ? <>Sherlock found <code>{lg.path}</code> but it is not valid JSON: {lg.error}. Fix the file, then check again.</>
              : <>Sherlock looked for a <code>langgraph.json</code> in <code>{project.dir}</code>, the folder where you started it{lg?.found ? ', and it lists no graphs' : ''}. It works with LangGraph apps served by <code>langgraph dev</code>.</>}
          </p>
          {!unreadable && (
            <div className="stack">
              <h2>1. Add a <code>langgraph.json</code> to your project folder</h2>
              <Snip code={LG_JSON} lang="json" label="Example langgraph.json" />
              <h2>2. Start your app</h2>
              <Cmd text="langgraph dev" />
              <a className="lnk u-row" href="https://docs.langchain.com/oss/python/langgraph/local-server" target="_blank" rel="noopener">
                How to set up a LangGraph app <SIcon name="ext" size="sm" />
              </a>
            </div>
          )}
        </div>
      </Frame>
    )
  }

  const multi = graphs.length > 1
  const view = ag.agents.length > 0
  const sub = multi ? `This project has ${graphs.length} graphs. Pick the one you want to debug.`
    : ag.up ? 'Check this is the app you want to debug.' : "It isn't running yet, and Sherlock needs it running to draw your agents."
  const host = (ag.url ?? '').replace(/^https?:\/\//, '')

  let primary
  let hint = ''
  if (!graph) { primary = { label: 'Continue', disabled: true, arrow: true }; hint = 'Pick a graph to continue.' }
  else if (!ag.up) primary = ag.booting ? { label: 'Starting...', disabled: true } : { label: 'Start it for me', onClick: ag.start }
  else if (ag.missing) primary = { label: 'Check again', onClick: () => window.location.reload() }
  else primary = { label: 'Continue', onClick: next, disabled: !view, arrow: true }

  return (
    <Frame {...frame} title="We found your app." sub={sub} primary={primary} hint={hint} tight={!!graph && !ag.up}>
      {multi && (
        <div className="su-pick" role="radiogroup" aria-label="Graph to debug">
          {graphs.map((g) => (
            <label key={g.name}>
              <input type="radio" name="graph" value={g.name} checked={graph === g.name} onChange={() => setPicked(g.name)} />
              <code>{g.name}</code>
            </label>
          ))}
        </div>
      )}
      {!graph ? (
        <div className="su-hero empty"><p>Pick a graph and its agents are drawn here.</p></div>
      ) : (
        <>
          <div className="su-hero">
            <SetupGraph
              agents={ag.up ? ag.agents : []}
              edges={ag.edges}
              ghost={graphs.find((g) => g.name === graph)?.agents ?? 6}
              label={view ? `Your agents in the order they run: ${ag.agents.map((a) => a.name).join(', ')}` : 'Your agents, not drawn yet'}
            />
          </div>
          {ag.up && view && (
            <p className="quiet">
              <code>{graph}</code> · {plural(ag.agents.length, 'agent')} · running at <code>{host}</code> <span className="okc"><SIcon name="check" size="sm" /></span>
            </p>
          )}
          {!ag.up && (
            <div className="u-stack-c">
              {ag.booting ? (
                <p className="quiet" role="status"><span className="u-spin" /> Starting your app. This takes a few seconds.</p>
              ) : (
                <>
                  <p className="quiet"><code>{graph}</code> · <span className="warnc">not running</span></p>
                  <div className="cmdw"><Cmd text="langgraph dev" /></div>
                </>
              )}
              {ag.died && (
                <Note icon="alert" tone="bad">
                  <p><b>Your app stopped right after it started.</b></p>
                  <p className="u-small">Run <code>langgraph dev</code> in your project folder in a terminal to see the error, fix it, then press the button again.</p>
                </Note>
              )}
              {ag.startError && <ErrorNote error={ag.startError} />}
              {ag.appError && <ErrorNote error={ag.appError} />}
            </div>
          )}
          {ag.up && ag.missing && (
            <Note icon="alert" tone="warn">
              <p><b>Your app is running, but it does not serve a graph called <code>{graph}</code>.</b></p>
              <p className="u-small">The app on <code>{host}</code> may be another project, or an older start of this one. Stop that one and start this project's app, then check again.</p>
            </Note>
          )}
          {ag.up && (ag.graphError || ag.teamsError) && <ErrorNote error={(ag.graphError ?? ag.teamsError)!} />}
        </>
      )}
    </Frame>
  )
}
