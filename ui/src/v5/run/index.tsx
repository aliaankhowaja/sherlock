import { useJson } from '../lib/api'
import type { GraphView } from '../lib/model'
import { fromGraph } from '../graph/adapt'
import { Canvas } from '../graph/Canvas'
import { Crumbs, Page } from '../shell/Shell'

/**
 * `/runs/:id`: one run on the canvas, with the diagnosis and replay. Owned by the run wave.
 * Placeholder body: the diagnosis graph with the culprit tinted, if this run has been diagnosed.
 */
export function RunScreen({ id }: { id: string }) {
  const { data, error } = useJson<GraphView>(`/api/diagnoses/${encodeURIComponent(id)}/graph`)
  return (
    <Page crumb={<Crumbs items={[{ label: 'Pipeline', to: '/' }, { label: id }]} />}>
      {data ? <Canvas {...fromGraph(data)} /> : <div className="empty-teach">{error ?? 'Loading…'}</div>}
    </Page>
  )
}
