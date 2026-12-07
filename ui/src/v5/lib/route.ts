import { useSyncExternalStore } from 'react'

const EVENT = 'sherlock:navigate'

function subscribe(onChange: () => void) {
  window.addEventListener('popstate', onChange)
  window.addEventListener(EVENT, onChange)
  return () => {
    window.removeEventListener('popstate', onChange)
    window.removeEventListener(EVENT, onChange)
  }
}

/** Current pathname. The server falls back to index.html, so real paths work. */
export function usePath(): string {
  return useSyncExternalStore(subscribe, () => window.location.pathname)
}

export function navigate(path: string) {
  if (path !== window.location.pathname) {
    window.history.pushState(null, '', path)
    window.dispatchEvent(new Event(EVENT))
  }
  window.scrollTo(0, 0)
}

export type RouteName =
  | 'welcome' | 'setup' | 'pipeline' | 'tests' | 'run' | 'overview' | 'sessions' | 'session'
  | 'agents' | 'agent' | 'rules' | 'recordings' | 'settings' | 'report' | 'notfound'

export interface Route {
  name: RouteName
  /** `:id` of `/runs/:id`, `/sessions/:id`, `/report/:id`; `:node` of `/agents/:node` (decoded). */
  id?: string
}

const STATIC: Record<string, RouteName> = {
  '/': 'pipeline', '/tests': 'tests', '/setup': 'setup', '/welcome': 'welcome', '/overview': 'overview', '/sessions': 'sessions',
  '/agents': 'agents', '/rules': 'rules', '/recordings': 'recordings', '/settings': 'settings',
}
const WITH_ID: Record<string, RouteName> = { runs: 'run', sessions: 'session', report: 'report', agents: 'agent' }

/** Match a pathname to a route. Pure, so it can be tested. */
export function matchRoute(path: string): Route {
  const p = path.length > 1 ? path.replace(/\/+$/, '') : path
  if (STATIC[p]) return { name: STATIC[p] }
  const m = /^\/([a-z]+)\/([^/]+)$/.exec(p)
  if (m && WITH_ID[m[1]]) return { name: WITH_ID[m[1]], id: decodeURIComponent(m[2]) }
  return { name: 'notfound' }
}

export function useRoute(): Route {
  return matchRoute(usePath())
}

/** `/runs/<id>` is the one URL for a run. */
export const runPath = (threadId: string) => `/runs/${encodeURIComponent(threadId)}`
export const sessionPath = (id: string) => `/sessions/${encodeURIComponent(id)}`
export const agentPath = (node: string) => `/agents/${encodeURIComponent(node)}`
export const reportPath = (threadId: string) => `/report/${encodeURIComponent(threadId)}`
