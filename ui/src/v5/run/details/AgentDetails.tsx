/** Full agent details (Input / Agent / Output) for one node of one run. Owned by the details+replay wave; stub until then. */
export interface AgentDetailsProps {
  runId: string
  goodRunId?: string | null
  node: string
  mode: 'this' | 'passing' | 'diff'
  onMode: (mode: 'this' | 'passing' | 'diff') => void
  onNav: (node: string) => void
  onClose: () => void
}

export default function AgentDetails({ node }: AgentDetailsProps) {
  return <div className="empty-teach">Details for {node} are coming.</div>
}
