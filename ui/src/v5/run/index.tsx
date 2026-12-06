import { Placeholder } from '../shell/Placeholder'

/** `/runs/:id`: one run on the canvas, with the diagnosis and replay. Owned by the run wave. */
export function RunScreen({ id }: { id: string }) {
  return <Placeholder title="Run" purpose="Why one test broke, and what changed." route={`/runs/${id}`} />
}
