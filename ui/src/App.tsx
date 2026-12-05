import './shell.css'
import './stage.css'
import './graph.css'
import './panels.css'
import './runs.css'
import './runpage.css'
import BigLab from './BigLab'
import RunPage from './RunPage'
import Runs from './Runs'
import { Link } from './parts'
import { usePath } from './route'

/** The run id in `/runs/<id>`: null when the path is not a run link, '' when the id is not valid percent-encoding. */
function runIdOf(path: string): string | null {
  const m = /^\/runs\/([^/]+)\/?$/.exec(path)
  try {
    return m ? decodeURIComponent(m[1]) : null
  } catch {
    return ''
  }
}

function NoRun() {
  return (
    <div className="runpage">
      <Link to="/" className="runpage-back">← All runs</Link>
      <p className="muted">This server has no run with that id.</p>
    </div>
  )
}

function App() {
  const path = usePath()
  const id = runIdOf(path)
  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href="/">Sherlock</a>
      </header>
      <main className="main">
        {path === '/dev/big' ? <BigLab /> : id === null ? <Runs /> : id ? <RunPage key={id} id={id} /> : <NoRun />}
      </main>
    </div>
  )
}

export default App
