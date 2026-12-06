import { useState } from 'react'

import { Icon, StatusIcon } from '../shell/Icon'
import { iconFor, shortAgo, type Group, type TestRow } from './tests'

const GROUPS: [Group, string][] = [['broke', 'Broke'], ['unknown', 'Broke, cause unclear'], ['ref', 'Needs a correct answer'], ['pass', 'Passing']]

/** The left panel: tests grouped by outcome, broken first, one line of status for each. */
export function TestsPanel({ tests, selected, onPick, onHide }: { tests: TestRow[]; selected?: string | null; onPick: (t: TestRow) => void; onHide?: () => void }) {
  const [filter, setFilter] = useState('')
  const [open, setOpen] = useState<Record<Group, boolean>>({ broke: true, unknown: true, ref: true, pass: false })
  const f = filter.trim().toLowerCase()
  return (
    <>
      <div className="ph">
        <span className="title">Tests</span>
        <span className="count mono dim">{tests.length}</span>
        <span className="grow" />
        {onHide ? <button className="icon-btn" aria-label="Hide tests panel" title="Hide tests panel" onClick={onHide}><Icon name="chevL" size="sm" /></button> : null}
      </div>
      <div className="nav-filter">
        <label className="field"><Icon name="search" size="sm" /><input placeholder="Filter tests" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter tests" /></label>
      </div>
      <div className="nav-scroll">
        {tests.length === 0 ? <div className="empty-note">No tests yet. Run <code className="mono">sherlock test</code> and they show up here.</div> : null}
        {GROUPS.map(([g, label]) => {
          const all = tests.filter((t) => t.group === g)
          if (!all.length && g !== 'broke' && g !== 'pass') return null
          const rows = all.filter((t) => !f || t.name.toLowerCase().includes(f) || t.key.toLowerCase().includes(f))
          const expanded = f ? true : open[g]
          return (
            <div key={g}>
              <button className="grp" aria-expanded={expanded} onClick={() => setOpen({ ...open, [g]: !open[g] })}>
                <Icon name="chev" size="xs" className="chev" />
                <span>{label}</span>
                <span className="count">{all.length}</span>
              </button>
              {expanded && !rows.length ? <div className="empty-note">{g === 'broke' ? 'Nothing broke.' : 'No matches.'}</div> : null}
              {expanded
                ? rows.map((t) => (
                    <button key={t.key} className="row" aria-current={selected === t.run.thread_id} onClick={() => onPick(t)}>
                      <StatusIcon s={iconFor(g)} />
                      <span className="name" title={t.key}>{t.name}</span>
                      <span className="age">{shortAgo(t.run.created_at)}</span>
                      <span className={`sub ${t.cause.length ? 'cause' : ''}`} style={t.cause.length ? { color: 'var(--cause)' } : undefined}>{t.line}</span>
                    </button>
                  ))
                : null}
            </div>
          )
        })}
      </div>
    </>
  )
}
