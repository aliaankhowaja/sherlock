import './shell.css'
import './stage.css'
import './graph.css'
import './panels.css'
import './verdict.css'
import './runs.css'
import BigLab from './BigLab'
import RunPage from './RunPage'
import Runs from './Runs'
import { usePath } from './route'

function App() {
  const path = usePath()
  const run = /^\/runs\/([^/]+)\/?$/.exec(path)
  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href="/">Sherlock</a>
      </header>
      <main className="main">
        {path === '/dev/big' ? <BigLab /> : run ? <RunPage key={run[1]} id={decodeURIComponent(run[1])} /> : <Runs />}
      </main>
    </div>
  )
}

export default App
