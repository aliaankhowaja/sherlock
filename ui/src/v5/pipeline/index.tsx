import { useState } from 'react'
import { useJson, type Team } from '../lib/api'
import type { GraphView } from '../lib/model'
import { useTeam } from '../lib/team'
import { fromGraph } from '../graph/adapt'
import { Canvas } from '../graph/Canvas'
import { Drawer } from '../inspector/Drawer'
import { Inspector, Section } from '../inspector/Inspector'
import { Crumbs, Page } from '../shell/Shell'
import { humanize } from '../lib/format'
import { Workspace } from '../shell/Workspace'

/**
 * `/` (the pipeline home) and `/tests` (the same workspace with the tests list). Owned by the pipeline wave.
 * Placeholder body: the team's real topology on the canvas, with the inspector and drawer shells wired to selection.
 */
export function PipelineScreen({ tests = false }: { tests?: boolean }) {
  const { team, error: teamError } = useTeam()
  return (
    <Page crumb={<Crumbs items={[{ label: tests ? 'Tests' : 'Pipeline' }]} />}>
      {team ? <TeamCanvas team={team} /> : <div className="empty-teach">{teamError ? `No server: ${teamError}` : 'Loading…'}</div>}
    </Page>
  )
}

function TeamCanvas({ team }: { team: Team }) {
  const { data, error } = useJson<GraphView>(`/api/teams/${encodeURIComponent(team.assistant_id)}/graph`)
  const [sel, setSel] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  if (error) return <div className="empty-teach">{error}</div>
  if (!data) return <div className="empty-teach">Loading…</div>
  const g = fromGraph(data)
  const node = data.nodes.find((n) => n.id === sel)
  const agents = data.nodes.filter((n) => n.role === 'node')
  const step = (d: number) => {
    const i = agents.findIndex((n) => n.id === open)
    return agents[i + d] ? () => setOpen(agents[i + d].id) : undefined
  }
  const opened = data.nodes.find((n) => n.id === open)
  return (
    <>
      <Workspace
        inspector={
          node ? (
            <Inspector title={humanize(node.id)} kind={node.kind} onClose={() => setSel(null)} onOpenDetails={node.role === 'node' ? () => setOpen(node.id) : undefined}>
              <Section title="What it is"><span className="mono">{node.id}</span></Section>
            </Inspector>
          ) : undefined
        }
      >
        <Canvas {...g} selected={sel} onSelect={setSel} onOpen={(id) => data.nodes.find((n) => n.id === id)?.role === 'node' && setOpen(id)} />
      </Workspace>
      {opened ? (
        <Drawer title={humanize(opened.id)} kind={opened.kind} onClose={() => setOpen(null)} onPrev={step(-1)} onNext={step(1)} input={<span className="dim">Input</span>} agent={<span className="dim">Agent</span>} output={<span className="dim">Output</span>} />
      ) : null}
    </>
  )
}
