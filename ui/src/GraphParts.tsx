import { BADGE_GAP, BADGE_PX, CAUSE_TAG, DIFFERS_BADGE, KIND_PX, KIND_SPACE, PRUNED_BADGE, STATUS_BADGE, TAG_PX, clip, measure, nameOf, type Badge, type Box } from './layout'
import { GLYPHS, type GNode } from './model'
import type { NodeStatus } from './api'

const KIND: Record<string, string> = { deterministic: 'code', llm: 'LLM', tool: 'tool' }

/** A small filled tab on a box's top edge: says "cause" or "differs" in words. */
function Tag({ x, text, cls }: { x: number; text: string; cls: string }) {
  return (
    <g className={`gn-tag ${cls}`}>
      <rect x={x} y={-9} width={measure(text, TAG_PX, 700, 0.3) + 12} height={16} rx={3} />
      <text x={x + 6} y={2.5}>{text}</text>
    </g>
  )
}

interface NodeProps {
  n: GNode
  b: Box
  cls: string
  badge: Badge | null
  diff: boolean
  cause?: boolean
  onSelect?: (id: string) => void
}

/** One pipeline node: its name (cut with an ellipsis if too long), kind, status word, and tabs for "cause" and "differs". */
export function NodeEl({ n, b, cls, badge, diff, cause, onSelect }: NodeProps) {
  if (n.role !== 'node') {
    return (
      <g className="gn gn-term" transform={`translate(${b.x},${b.y})`}>
        <rect className="gn-box" width={b.w} height={b.h} rx={13} />
        <text x={b.w / 2} y={b.h / 2 + 4} textAnchor="middle">{n.role === 'start' ? 'input' : 'output'}</text>
      </g>
    )
  }
  const stage = n.id.startsWith('stage:')
  const name = nameOf(n)
  const pick = () => onSelect?.(n.id)
  const kind = stage ? n.reason : KIND[n.kind ?? ''] ?? n.kind
  const kindW = kind ? measure(kind.toUpperCase(), KIND_PX, 600, KIND_SPACE) : 0
  const word = badge ? clip(badge[1], Math.max(30, b.w - 10 - kindW - BADGE_GAP - 18 - 10), BADGE_PX) : ''
  const wordW = measure(word, BADGE_PX)
  const note = [cause && CAUSE_TAG, diff && DIFFERS_BADGE[1]].filter(Boolean).join(', ')
  return (
    <g className={`${cls}${stage ? ' gn-stage' : ''}`} transform={`translate(${b.x},${b.y})`} tabIndex={0} role="button" aria-label={`${name}${badge ? `, ${badge[1]}` : ''}${note ? `, ${note}` : ''}`} onClick={pick} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && pick()}>
      <title>{stage ? `Stage ${name}: ${n.reason}. Click to expand.` : n.id}</title>
      {stage && <rect className="gn-stack" x={4} y={-4} width={b.w} height={b.h} rx={3} />}
      <rect className="gn-box" width={b.w} height={b.h} rx={4} />
      <text x={10} y={23} className="gn-name">{clip(name, b.w - 20, 14, 700)}</text>
      {kind && <text x={10} y={b.h - 11} className="gn-kind">{kind}</text>}
      {badge && (
        <g className="gn-mark">
          <path className={`gn-glyph g-${badge[0]}`} d={GLYPHS[badge[0]]} transform={`translate(${b.w - 10 - wordW - 18},${b.h - 22}) scale(1.2)`} />
          <text x={b.w - 10} y={b.h - 11} textAnchor="end" className="gn-badge">{word}</text>
        </g>
      )}
      {cause && <Tag x={8} text={CAUSE_TAG} cls="tag-cause" />}
      {diff && <Tag x={b.w - 8 - measure(DIFFERS_BADGE[1], TAG_PX, 700, 0.3) - 12} text={DIFFERS_BADGE[1]} cls="tag-diff" />}
      <rect className="gn-ring" x={-5} y={-5} width={b.w + 10} height={b.h + 10} rx={7} />
    </g>
  )
}

/** Swatch plus word for each node style on show. The words are the same strings the nodes carry. */
export function Legend({ nodes, diff }: { nodes: GNode[]; diff: boolean }) {
  const has = (s: NodeStatus, pruned: boolean) => nodes.some((n) => n.status === s && !!n.verdict?.pruned === pruned)
  const items: [string, string][] = [
    ...(has('culprit', false) ? [['st-culprit', STATUS_BADGE.culprit[1]] as [string, string]] : []),
    ...(has('cleared', false) ? [['st-cleared', STATUS_BADGE.cleared[1]] as [string, string]] : []),
    ...(has('abstained', false) ? [['st-abstained', STATUS_BADGE.abstained[1]] as [string, string]] : []),
    ...(has('unverified', false) ? [['st-unverified', STATUS_BADGE.unverified[1]] as [string, string]] : []),
    ...(has('unverified', true) ? [['st-unverified', PRUNED_BADGE[1]] as [string, string]] : []),
  ]
  return (
    <ul className="glegend" aria-label="Legend">
      {items.filter(([, t], i) => items.findIndex((x) => x[1] === t) === i).map(([c, t]) => <li key={t}><span className={`gsw ${c}`} aria-hidden="true" />{t}</li>)}
      {diff && <li><span className="gsw gsw-diff" aria-hidden="true" />{DIFFERS_BADGE[1]}</li>}
    </ul>
  )
}

/** Overview of a large graph: every node as a dot-sized box, the visible window outlined; click to move there. */
export function Minimap({ boxes, classOf, width, height, view, onJump }: { boxes: Map<string, Box>; classOf: (id: string) => string; width: number; height: number; view: Box; onJump: (x: number, y: number) => void }) {
  return (
    <svg
      style={{ height: Math.max(36, Math.min(110, (230 * height) / width)) }}
      className="minimap"
      viewBox={`0 0 ${width} ${height}`}
      aria-label="Overview; click to move the view"
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect()
        const s = Math.max(width / r.width, height / r.height)
        onJump((e.clientX - r.left) * s - (r.width * s - width) / 2, (e.clientY - r.top) * s - (r.height * s - height) / 2)
      }}
    >
      {[...boxes].map(([id, b]) => <rect key={id} className={`mm ${classOf(id)}`} x={b.x} y={b.y} width={b.w} height={b.h} />)}
      <rect className="mm-view" x={view.x} y={view.y} width={view.w} height={view.h} />
    </svg>
  )
}
