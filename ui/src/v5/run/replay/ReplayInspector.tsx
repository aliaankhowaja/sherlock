import { differingKeys, outOf } from '../../lib/diff'
import { humanize } from '../../lib/format'
import { Inspector, Section } from '../../inspector/Inspector'
import { KvRows } from '../details/parts'
import type { FullFrame } from './frames'
import type { ReplayFrame } from './Replay'

/** The real input and output of one agent at one replay frame, read from the forked run's steps. */
export function ReplayInspector({ node, frame, onClose }: { node: string; frame: ReplayFrame; onClose: () => void }) {
  const f = frame as FullFrame
  const restored = f.restored.includes(node)
  const idx = f.rel?.findIndex((s) => s.node === node) ?? -1
  const ranYet = idx >= 0 && idx <= f.at
  const forkStep = f.fork?.find((s) => s.node === node)
  const failed = f.failed?.[node]
  const step = ranYet ? forkStep : (failed ?? forkStep)
  const where = `Experiment ${f.trial} · step ${f.step} of ${f.total}`
  const badge = restored ? <span className="chip ok">Passing run</span>
    : ranYet ? <span className="chip ok">Recomputed with passing-run input</span>
    : <span className="chip changed">As in the failing run</span>
  const why = restored ? 'Put back as it ran in the passing run, so it receives and returns the passing-run values.'
    : ranYet ? 'Not put back. A passing-run value flowed in from upstream, so this agent ran again.'
    : 'Not touched yet in this experiment. It still holds the failing run’s values.'
  return (
    <Inspector title={humanize(node)} kind={step?.kind ?? null} onClose={onClose} meta={<><span className="mono">{where}</span>{badge}</>}>
      <p className="dim small" style={{ margin: 0, padding: '10px 12px 6px' }}>{why}</p>
      {step ? (
        <>
          <Section title="Output"><KvRows mine={outOf(step)} mode="this" changed={failed ? differingKeys(outOf(step), outOf(failed)) : []} /></Section>
          <Section title="Input" open={false}><KvRows mine={step.input} mode="this" changed={failed ? differingKeys(step.input, failed.input) : []} /></Section>
        </>
      ) : (
        <p className="dim small" style={{ padding: '6px 12px' }}>This agent has no recorded step in this experiment.</p>
      )}
    </Inspector>
  )
}
