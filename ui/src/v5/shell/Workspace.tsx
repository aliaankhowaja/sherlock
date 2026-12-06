import type { ReactNode } from 'react'

/**
 * The run/pipeline layout: optional left list, the centre (put a `<Canvas>` in it), optional right inspector.
 * Pass `inspector` only while something is selected; the centre refits as the panel slides in.
 */
export function Workspace({ left, inspector, children }: { left?: ReactNode; inspector?: ReactNode; children: ReactNode }) {
  return (
    <div className={`work ${left ? '' : 'no-left'} ${inspector ? '' : 'no-right'}`} style={{ height: '100%' }}>
      <aside className="pane left" aria-label="List">{left}</aside>
      <section className="pane center" style={{ gridTemplateRows: 'minmax(0,1fr)', position: 'relative' }}>{children}</section>
      <aside className="pane right" aria-label="Details">{inspector}</aside>
    </div>
  )
}
