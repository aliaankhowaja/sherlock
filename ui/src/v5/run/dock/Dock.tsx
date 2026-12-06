/** Bottom dock of the run screen: Timeline, Experiments, Compare, Raw events. Owned by the details+replay wave; stub until then. */
export interface DockProps {
  runId: string
  goodRunId?: string | null
  onSelectNode: (node: string) => void
}

export default function Dock(props: DockProps) {
  void props
  return null
}
