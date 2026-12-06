import { Placeholder } from '../shell/Placeholder'

// The track screens: how the pipeline is doing over time. Owned by the track wave.
export { OverviewScreen } from './Overview'
export { SessionsScreen, SessionScreen } from './Sessions'
export { AgentsScreen, AgentScreen } from './Agents'
export const RulesScreen = () => <Placeholder title="Rules" purpose="What counts as a right answer." route="/rules" />
export const RecordingsScreen = () => <Placeholder title="Recordings" purpose="What Sherlock has stored." route="/recordings" />
export const SettingsScreen = () => <Placeholder title="Settings" purpose="How Sherlock connects to your app and replays runs." route="/settings" />
export const ReportScreen = ({ id }: { id: string }) => <Placeholder title="Report" purpose="A read-only summary you can share." route={`/report/${id}`} />
