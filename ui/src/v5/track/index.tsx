import { Placeholder } from '../shell/Placeholder'

// The track screens: how the pipeline is doing over time. Owned by the track wave.
export { OverviewScreen } from './Overview'
export { SessionsScreen, SessionScreen } from './Sessions'
export { AgentsScreen, AgentScreen } from './Agents'
export { RulesScreen } from './Rules'
export { RecordingsScreen } from './Recordings'
export const SettingsScreen = () => <Placeholder title="Settings" purpose="How Sherlock connects to your app and replays runs." route="/settings" />
export const ReportScreen = ({ id }: { id: string }) => <Placeholder title="Report" purpose="A read-only summary you can share." route={`/report/${id}`} />
