import { useState, type ReactNode } from 'react'
import { useTeam } from '../lib/team'
import { useRoute, type RouteName } from '../lib/route'
import { Icon } from './Icon'
import type { IconName } from './icons'
import { Link } from './Link'
import { ThemeToggle } from './ThemeToggle'

const NAV: { to: string; label: string; icon: IconName; names: RouteName[] }[] = [
  { to: '/', label: 'Pipeline', icon: 'group', names: ['pipeline', 'run', 'setup', 'report'] },
  { to: '/tests', label: 'Tests', icon: 'tests', names: ['tests'] },
  { to: '/overview', label: 'Overview', icon: 'grid', names: ['overview'] },
  { to: '/sessions', label: 'Sessions', icon: 'history', names: ['sessions', 'session'] },
  { to: '/agents', label: 'Agents', icon: 'bot', names: ['agents', 'agent'] },
  { to: '/rules', label: 'Rules', icon: 'scale', names: ['rules'] },
  { to: '/recordings', label: 'Recordings', icon: 'db', names: ['recordings'] },
]

const RAIL_KEY = 'sherlock-rail' // 'icons' = collapsed
const RUN_KEY = 'sherlock-rail-run' // 'wide' = expanded on the run screen, which is collapsed by default
const read = (k: string) => {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}

function Rail({ name }: { name: RouteName }) {
  const { teams, team, setTeam, error } = useTeam()
  const inRun = name === 'run'
  const [stored, setStored] = useState({ icons: read(RAIL_KEY) === 'icons', wide: read(RUN_KEY) === 'wide' })
  const compact = inRun ? !stored.wide : stored.icons
  const [menu, setMenu] = useState(false)
  const [help, setHelp] = useState(false)
  const toggle = () => {
    const next = inRun ? { ...stored, wide: !stored.wide } : { ...stored, icons: !stored.icons }
    setStored(next)
    try {
      localStorage.setItem(inRun ? RUN_KEY : RAIL_KEY, inRun ? (next.wide ? 'wide' : 'compact') : next.icons ? 'icons' : 'full')
    } catch {
      /* no storage */
    }
  }
  const item = (n: { to: string; label: string; icon: IconName; names?: RouteName[] }) => (
    <Link key={n.to} className="ri" to={n.to} aria-current={n.names?.includes(name) ? 'page' : undefined} title={n.label}>
      <Icon name={n.icon} />
      <span className="lbl">{n.label}</span>
    </Link>
  )
  return (
    <nav className={`rail ${compact ? 'compact' : ''}`} aria-label="Main">
      <div className="rail-top">
        <Link to="/" className="brand" aria-label="Sherlock home">
          <img className="logo-l" src="/logo.svg" alt="" />
          <img className="logo-d" src="/logo-tile.svg" alt="" />
          <span className="lbl">Sherlock</span>
        </Link>
        <div style={{ position: 'relative' }}>
          <button className="pipe" aria-haspopup="menu" aria-expanded={menu} title={`Team: ${team?.name ?? team?.graph_id ?? '…'}`} onClick={() => setMenu(!menu)}>
            <span className="av">{(team?.name ?? team?.graph_id ?? '?')[0].toUpperCase()}</span>
            <span className="lbl">
              <b>{team?.name ?? team?.graph_id ?? (error ? 'No server' : 'Loading…')}</b>
              <span>{teams ? `${teams.length} team${teams.length === 1 ? '' : 's'}` : ' '}</span>
            </span>
            <Icon name="chev" size="xs" className="lbl" />
          </button>
          {menu && teams ? (
            <div className="pop" role="menu" style={{ position: 'absolute', left: 0, top: 'calc(100% - 2px)', minWidth: 200 }}>
              {teams.map((t) => (
                <button key={t.assistant_id} role="menuitem" className={`it ${t.assistant_id === team?.assistant_id ? 'on' : ''}`} onClick={() => (setTeam(t.assistant_id), setMenu(false))}>
                  {t.name ?? t.graph_id}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>
      <div className="rail-nav">{NAV.map(item)}</div>
      <div className="rail-bot">
        <div className={`rec ${error ? 'off' : ''}`} title={error ? 'The server is not answering' : 'Connected to Sherlock'}>
          <span className="dot" />
          <span className="lbl">{error ? 'Offline' : 'Connected'}</span>
        </div>
        <button className="ri" title="Help" onClick={() => setHelp(true)}>
          <Icon name="help" />
          <span className="lbl">Help</span>
        </button>
        {item({ to: '/settings', label: 'Settings', icon: 'gear', names: ['settings'] })}
        <button className="ri" title={`${compact ? 'Expand' : 'Collapse'} the sidebar`} onClick={toggle}>
          <Icon name={compact ? 'chevR' : 'chevL'} />
          <span className="lbl">Collapse</span>
        </button>
      </div>
      {help ? <Help onClose={() => setHelp(false)} /> : null}
    </nav>
  )
}

function Help({ onClose }: { onClose: () => void }) {
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="palette" role="dialog" aria-label="Help" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <div className="res" style={{ padding: 18 }}>
          <h2 style={{ margin: '0 0 8px', fontSize: 16 }}>Help</h2>
          <p className="muted">Sherlock finds which agent broke a test. Open a test, then find the cause.</p>
          <p className="dim">Canvas: drag to move, scroll to zoom, Tab between agents, Enter opens an agent, Esc closes it.</p>
          <button className="btn" autoFocus onClick={onClose}>Close</button>
        </div>
      </div>
    </>
  )
}

/** The app frame: the rail on the left, the routed screen in `<main>`. */
export function Shell({ children }: { children: ReactNode }) {
  const route = useRoute()
  return (
    <div id="app" className={route.name === 'run' ? 'in-run' : ''}>
      <Rail name={route.name} />
      <main id="main">{children}</main>
    </div>
  )
}

/**
 * Every screen starts with this: breadcrumb on the left, `actions` on the right, then the theme toggle.
 * `children` is the screen body (give a scrolling screen `<div className="page">`; a canvas screen fills the space).
 */
export function Page({ crumb, actions, children }: { crumb: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="ws" style={{ gridTemplateRows: '44px minmax(0,1fr)' }}>
      <header className="ws-head">
        <nav className="crumbs" aria-label="Breadcrumb">{crumb}</nav>
        <div className="grow" />
        {actions}
        <ThemeToggle />
      </header>
      <div style={{ minHeight: 0, overflow: 'auto', position: 'relative' }}>{children}</div>
    </div>
  )
}

/** Breadcrumb: earlier items are links back, the last is the current place. */
export function Crumbs({ items }: { items: { label: ReactNode; to?: string; icon?: ReactNode }[] }) {
  return (
    <>
      {items.map((c, i) => {
        const last = i === items.length - 1
        return (
          <span key={i} style={{ display: 'contents' }}>
            {i > 0 ? <span className="sep">/</span> : null}
            {last || !c.to ? (
              <span className="cur">{c.icon}<span className="nm">{c.label}</span></span>
            ) : (
              <Link to={c.to} className="crumb-back"><Icon name="chevL" size="xs" />{c.label}</Link>
            )}
          </span>
        )
      })}
    </>
  )
}
