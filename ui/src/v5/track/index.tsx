import { Placeholder } from '../shell/Placeholder'

// The track screens: how the pipeline is doing over time. Owned by the track wave.
export const OverviewScreen = () => <Placeholder title="Overview" purpose="How healthy is this pipeline?" route="/overview" />
export const SessionsScreen = () => <Placeholder title="Sessions" purpose="Each time you ran sherlock test." route="/sessions" />
export const SessionScreen = ({ id }: { id: string }) => <Placeholder title="Session" purpose="One test session." route={`/sessions/${id}`} />
export const AgentsScreen = () => <Placeholder title="Agents" purpose="Each agent's track record." route="/agents" />
export const AgentScreen = ({ node }: { node: string }) => <Placeholder title="Agent" purpose="One agent's record." route={`/agents/${node}`} />
export const RulesScreen = () => <Placeholder title="Rules" purpose="What counts as a right answer." route="/rules" />
export const RecordingsScreen = () => <Placeholder title="Recordings" purpose="What Sherlock has stored." route="/recordings" />
export const SettingsScreen = () => <Placeholder title="Settings" purpose="How Sherlock connects to your app and replays runs." route="/settings" />
export const ReportScreen = ({ id }: { id: string }) => <Placeholder title="Report" purpose="A read-only summary you can share." route={`/report/${id}`} />
