import { useEffect, useState, type ReactNode } from 'react'
import { api, errorText, useJson, type AppState, type Info } from '../lib/api'
import { useTheme } from '../lib/theme'
import { Link } from '../shell/Link'
import { Crumbs, Page } from '../shell/Shell'
import { Async, Head } from './common'

const Row = ({ t, d, children }: { t: ReactNode; d?: ReactNode; children?: ReactNode }) => (
  <div className="setrow"><div><div className="t">{t}</div>{d ? <div className="d">{d}</div> : null}</div>{children}</div>
)

function AppRow({ info }: { info: Info }) {
  const first = useJson<AppState>('/api/app')
  const [state, setState] = useState<AppState | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const app = state ?? first.data
  const starting = app?.state === 'starting'
  useEffect(() => {
    if (!starting) return
    const t = setInterval(() => api.app().then(setState, () => undefined), 1500)
    return () => clearInterval(t)
  }, [starting])
  const act = async (go: () => Promise<AppState>) => {
    setBusy(true)
    setErr(null)
    try {
      setState(await go())
    } catch (e) {
      setErr(errorText(e))
    }
    setBusy(false)
  }
  const enabled = info.run?.enabled === true
  const chip = app?.state === 'running' ? 'ok' : app?.state === 'starting' ? 'changed' : 'unknown'
  return (
    <Row
      t="Your app"
      d={<>
        <span className="mono">{app?.url ?? info.url}</span>
        {app?.state === 'running' && !app.started_by_sherlock ? ' · started outside Sherlock, so Sherlock cannot stop it' : ''}
        {!enabled ? ' · Start and Stop need sherlock serve --project' : ''}
        {err ? <><br /><span className="err" role="alert">{err}</span></> : null}
      </>}
    >
      <span className="actions">
        {first.error ? <span className="chip unknown">unreachable</span> : app ? <span className={`chip ${chip}`}>{app.state}</span> : null}
        {app?.state === 'stopped' ? <button className="btn sm" disabled={!enabled || busy} onClick={() => act(api.appStart)}>Start</button> : null}
        {app?.started_by_sherlock && app.state !== 'stopped' ? <button className="btn sm" disabled={!enabled || busy} onClick={() => act(api.appStop)}>{busy ? 'Stopping…' : 'Stop'}</button> : null}
      </span>
    </Row>
  )
}

export function SettingsScreen() {
  const [tab, setTab] = useState<'connection' | 'appearance'>('connection')
  const [theme, setTheme] = useTheme()
  const { data, error, loading } = useJson<Info>('/api/info')
  const tabs = { connection: 'Connection', appearance: 'Appearance' }
  return (
    <Page crumb={<Crumbs items={[{ label: 'Settings' }]} />}>
      <div className="page settings">
        <Head title="Settings" purpose="How Sherlock connects to your app and replays runs." />
        <div className="page-b">
          <div className="set-grid">
            <nav className="subnav" aria-label="Settings sections">
              {Object.entries(tabs).map(([k, v]) => (
                <button key={k} aria-current={tab === k} onClick={() => setTab(k as typeof tab)}>{v}</button>
              ))}
            </nav>
            <section className="card setcard">
              <h2>{tabs[tab]}</h2>
              {tab === 'appearance' ? (
                <Row t="Theme" d="Light by default. Your choice is remembered in this browser.">
                  <div className="seg" role="group" aria-label="Theme">
                    <button aria-pressed={theme === 'dark'} onClick={() => setTheme('dark')}>Dark</button>
                    <button aria-pressed={theme === 'light'} onClick={() => setTheme('light')}>Light</button>
                  </div>
                </Row>
              ) : (
                <Async error={error} loading={loading}>
                  {data ? (
                    <>
                      <AppRow info={data} />
                      <Row t="Where runs are read from" d={<>{data.source}{data.server_version ? <> · server version <span className="mono">{data.server_version}</span></> : null}</>} />
                      <Row t="Project folder" d={<span className="mono">{data.run?.project ?? 'none: sherlock serve was started without --project'}</span>} />
                      <Row t="Engine" d={<span className="mono">{data.run?.program ?? 'not set'}</span>}>
                        <span className={`chip ${data.run?.enabled ? 'ok' : 'unknown'}`}>{data.run?.enabled ? 'on' : 'off'}</span>
                      </Row>
                      <Row t="Recordings and sessions" d={<>Kept in <span className="mono">{data.sherlock_dir}</span></>}>
                        <Link className="btn sm" to="/recordings">Open Recordings</Link>
                      </Row>
                      <Row t="Right answers" d="The rules in sherlock.yaml that every run is checked against."><Link className="btn sm" to="/rules">Open Rules</Link></Row>
                    </>
                  ) : null}
                </Async>
              )}
            </section>
          </div>
        </div>
      </div>
    </Page>
  )
}
