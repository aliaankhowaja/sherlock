import type { ReactNode } from 'react'

/** What the canvas shows at one replay frame. */
export interface ReplayFrame {
  trial: number
  step: number
  total: number
  caption: string
  statusByNode: Record<string, 'cause' | 'changed' | 'pass' | 'notrun'>
  chips: { node: string; key: string; value: string }[]
  restored: string[]
}

/** "Replay how we found it": steps through the diagnosis experiments. Owned by the details+replay wave; stub until then. */
export interface ReplayProps {
  runId: string
  onFrame: (frame: ReplayFrame | null) => void
  onExit: () => void
  /** Clicking an agent or chip during replay: the run screen opens this in its inspector. */
  renderInspector?: (node: string, frame: ReplayFrame) => ReactNode
}

export default function Replay({ onExit }: ReplayProps) {
  return (
    <div className="empty-teach">
      Replay is coming. <button className="btn sm" onClick={onExit}>Exit</button>
    </div>
  )
}
