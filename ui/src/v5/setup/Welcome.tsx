import type { CSSProperties } from 'react'
import { useJson } from '../lib/api'
import { humanize } from '../lib/format'
import type { GraphView } from '../lib/model'
import { useTeam } from '../lib/team'
import { Link } from '../shell/Link'
import { ThemeToggle } from '../shell/ThemeToggle'
import { SIcon } from './parts'
import { markWelcomed } from './welcomed'
import './setup.css'

const MAX = 4

/** The method in one picture, drawn with the names of the agents in the real graph. */
function Art({ agents }: { agents: string[] }) {
  const shown = agents.slice(0, MAX)
  const names = shown.length ? shown : Array(3).fill('') // no app to look at yet: empty boxes
  const more = agents.length - shown.length
  const cells = more > 0 ? [...names, `+${more} more`] : names
  const ci = Math.min(1, names.length - 1)
  const ws = cells.map((n) => (n ? Math.round(n.length * 7.1 + 24) : 80))
  const gap = 18, x0 = 18
  const causeX = x0 + ws.slice(0, ci).reduce((a, w) => a + w + gap, 0) + ws[ci] / 2
  const W = x0 + ws.reduce((a, w) => a + w + gap, 0) + 58 + 18
  const row = (y: number, label: string, swapped: boolean) => {
    let x = x0
    const out = []
    out.push(<text key="l" x={x0} y={swapped ? y + 56 : y - 16} className="wa-l">{label}</text>)
    cells.forEach((n, i) => {
      const w = ws[i]
      const cls = i === ci ? (swapped ? 'sw' : 'bad') : swapped && i > ci && i < names.length ? 'fix' : ''
      out.push(
        <g key={`n${i}`} className={`wa-n ${cls}`} style={{ '--d': `${swapped ? 500 + i * 260 : i * 60}ms` } as CSSProperties}>
          <rect x={x} y={y} width={w} height={34} rx={8} strokeDasharray={!n || i >= names.length ? '4 3' : undefined} />
          {n && <text x={x + w / 2} y={y + 21.5} textAnchor="middle">{n}</text>}
        </g>,
      )
      if (i < cells.length - 1) out.push(<path key={`e${i}`} className={`wa-e ${swapped && i >= ci ? 'fix' : ''}`} style={{ '--d': `${swapped ? 700 + i * 260 : 0}ms` } as CSSProperties} d={`M${x + w + 3},${y + 17} h12`} />)
      x += w + gap
    })
    out.push(
      <g key="a" className={`wa-a ${swapped ? 'ok' : 'bad'}`} style={{ '--d': `${swapped ? 1900 : 300}ms` } as CSSProperties}>
        <rect x={x} y={y} width={58} height={34} rx={17} />
        <text x={x + 29} y={y + 21.5} textAnchor="middle">{swapped ? '✓' : '✗'}</text>
      </g>,
    )
    return out
  }
  return (
    <svg viewBox={`0 0 ${W} 250`} className="wart">
      <g>{row(40, 'This run: the answer is wrong', false)}{row(148, `Experiment: ${names[ci] || 'one agent'} put back from the passing run`, true)}</g>
      <path d={`M${causeX},80 C${causeX},104 ${causeX},116 ${causeX},140`} className="wa-arrow" markerEnd="url(#wah)" />
      <text x={causeX + 12} y={114} className="wa-l">put back</text>
      <defs><marker id="wah" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M1,1 L9,5 L1,9" fill="none" stroke="currentColor" strokeWidth="1.6" /></marker></defs>
    </svg>
  )
}

export function WelcomeScreen() {
  const { team } = useTeam()
  const graph = useJson<GraphView>(team ? `/api/teams/${encodeURIComponent(team.assistant_id)}/graph` : null)
  const agents = (graph.data?.nodes ?? []).filter((n) => n.role === 'node').sort((a, b) => a.layer - b.layer || a.row - b.row).map((n) => humanize(n.id))
  return (
    <div className="welcome">
      <div className="su-welcome-theme"><ThemeToggle /></div>
      <div className="wl">
        <div className="brand">
          <img className="logo-l" src="/logo.svg" alt="" />
          <img className="logo-d" src="/logo-tile.svg" alt="" />
          <span>Sherlock</span>
        </div>
        <h1>Sherlock finds which agent in your LangGraph app caused a test to fail.</h1>
        <p className="lede">It replays your recorded runs offline and puts agents back the way they ran in the last passing run, one at a time, until the answer is right again.</p>
        <div className="choices">
          <Link className="choice" to="/setup" onClick={markWelcomed}>
            <span className="ci"><SIcon name="plug" /></span>
            <span><b>Connect my app</b><span>Point Sherlock at your LangGraph project and run your tests through it.</span></span>
            <SIcon name="next" size="sm" />
          </Link>
          <Link className="choice" to="/" onClick={markWelcomed}>
            <span className="ci"><SIcon name="compass" /></span>
            <span>
              <b>Explore the demo</b>
              <span>{team && agents.length ? `Open the project Sherlock already has: ${team.graph_id}, with ${agents.length} agents.` : 'Look around with the runs Sherlock already has recorded.'}</span>
            </span>
            <SIcon name="next" size="sm" />
          </Link>
        </div>
        <p className="fine"><SIcon name="lock" size="xs" />Recordings stay on this machine. Replays never make live LLM or API calls.</p>
      </div>
      <div className="wr" aria-hidden="true">
        <Art agents={agents} />
        <p className="art-cap">If putting back one agent fixes the answer, that agent caused it.</p>
      </div>
    </div>
  )
}
