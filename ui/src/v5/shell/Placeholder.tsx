import type { ReactNode } from 'react'
import { Crumbs, Page } from './Shell'

/** What a not-yet-built screen shows. The screen's owner replaces it; the route and `Page` frame stay. */
export function Placeholder({ title, purpose, route, children }: { title: string; purpose: string; route: string; children?: ReactNode }) {
  return (
    <Page crumb={<Crumbs items={[{ label: title }]} />}>
      <div className="page">
        <header className="page-h">
          <div className="ph-row">
            <div>
              <h1>{title}</h1>
              <p className="purpose">{purpose}</p>
            </div>
          </div>
        </header>
        <div className="teach">
          <div>
            <div className="tt">Placeholder</div>
            <p>
              <span className="mono">{route}</span> is not built yet. Build it in this folder; use <span className="mono">api</span> from <span className="mono">lib/api</span> for data.
            </p>
          </div>
        </div>
        {children}
      </div>
    </Page>
  )
}
