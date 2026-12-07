import { useRoute } from './lib/route'
import { PipelineScreen } from './pipeline'
import { RunScreen } from './run'
import { SetupScreen, WelcomeScreen } from './setup'
import { useFirstVisit } from './setup/welcomed'
import { Shell } from './shell/Shell'
import { Placeholder } from './shell/Placeholder'
import { AgentScreen, AgentsScreen, OverviewScreen, RecordingsScreen, ReportScreen, RulesScreen, SessionScreen, SessionsScreen, SettingsScreen } from './track'

export default function App() {
  const r = useRoute()
  const id = r.id ?? ''
  const firstVisit = useFirstVisit(r.name)
  // Welcome and Setup are full-page flows, drawn without the rail.
  if (firstVisit) return null
  if (r.name === 'welcome') return <WelcomeScreen />
  if (r.name === 'setup') return <SetupScreen />
  return (
    <Shell>
      {r.name === 'pipeline' ? <PipelineScreen />
        : r.name === 'tests' ? <PipelineScreen tests />
        : r.name === 'run' ? <RunScreen id={id} />
        : r.name === 'overview' ? <OverviewScreen />
        : r.name === 'sessions' ? <SessionsScreen />
        : r.name === 'session' ? <SessionScreen id={id} />
        : r.name === 'agents' ? <AgentsScreen />
        : r.name === 'agent' ? <AgentScreen node={id} />
        : r.name === 'rules' ? <RulesScreen />
        : r.name === 'recordings' ? <RecordingsScreen />
        : r.name === 'settings' ? <SettingsScreen />
        : r.name === 'report' ? <ReportScreen id={id} />
        : <Placeholder title="Not found" purpose="There is no screen at this address." route={window.location.pathname} />}
    </Shell>
  )
}
