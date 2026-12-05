import { clipSegs, type Seg } from './diff'
import './diff.css'

/** Text with its changed part highlighted as `<ins>` (this run) or `<del>` (passing run). With `max`, shows a window around the first change. */
export default function Marked({ segs, tag, max }: { segs: Seg[]; tag: 'ins' | 'del'; max?: number }) {
  const total = segs.reduce((n, s) => n + s.text.length, 0)
  let view = segs
  let head = false
  let tail = false
  if (max && total > max) {
    let at = 0
    for (const s of segs) {
      if (s.changed) break
      at += s.text.length
    }
    const from = Math.max(0, at - 24)
    view = clipSegs(segs, from, from + max)
    head = from > 0
    tail = from + max < total
  }
  const Tag = tag
  return (
    <>
      {head && '…'}
      {view.map((s, i) => (s.changed ? <Tag key={i}>{s.text}</Tag> : s.text))}
      {tail && '…'}
    </>
  )
}
