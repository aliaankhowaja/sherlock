import type { ReactNode } from 'react'
import { Icon } from '../shell/Icon'
import { kindIcon, kindLabel } from '../shell/icons'
import type { Kind } from '../lib/model'

/** Right-hand panel: agent name + kind, a meta row (chips), "Open details", then sections. Put it in `<Workspace inspector>`. */
export function Inspector({ title, kind, meta, onClose, onOpenDetails, tone, children }: {
  title: string
  kind?: Kind
  /** Chips / small facts under the title (use `<span className="chip cause">` etc.). */
  meta?: ReactNode
  onClose: () => void
  /** Shows the "Open details ↵" button when given. */
  onOpenDetails?: () => void
  /** `cause` tints changed values red. */
  tone?: 'cause'
  children?: ReactNode
}) {
  return (
    <>
      <div className={`insp-h ${tone === 'cause' ? 'cause-ctx' : ''}`}>
        <div className="top">
          {kind !== undefined ? <Icon name={kindIcon(kind)} /> : null}
          <span className="nm">{title}</span>
          {kind !== undefined ? <span className="k">{kindLabel(kind)}</span> : null}
          <button className="icon-btn x" aria-label="Close" title="Close  Esc" onClick={onClose}><Icon name="x" size="sm" /></button>
        </div>
        {meta ? <div className="meta">{meta}</div> : null}
        {onOpenDetails ? (
          <button className="btn wide" onClick={onOpenDetails}><Icon name="expand" size="xs" />Open details<kbd>↵</kbd></button>
        ) : null}
      </div>
      <div className="insp-body">{children}</div>
    </>
  )
}

/** A collapsible section of the inspector. `right` is a count or chip on the header's right. */
export function Section({ title, right, open = true, children }: { title: string; right?: ReactNode; open?: boolean; children: ReactNode }) {
  return (
    <details className="sec" open={open}>
      <summary>
        <Icon name="chev" size="xs" className="chev" />
        {title}
        {right ? <span className="r">{right}</span> : null}
      </summary>
      <div className="bd">{children}</div>
    </details>
  )
}
