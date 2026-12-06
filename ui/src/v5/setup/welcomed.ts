import { useEffect } from 'react'
import type { RouteName } from '../lib/route'

// The first visit to `/` opens the Welcome page; the choice made there is remembered, so later visits open the Pipeline.
const KEY = 'sherlock-welcomed'

const welcomed = () => {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return true // no storage: do not send people to Welcome on every visit
  }
}

export function markWelcomed() {
  try {
    localStorage.setItem(KEY, '1')
  } catch {
    /* no storage */
  }
}

/** True while `/` is about to be replaced by `/welcome` (first visit); render nothing then. */
export function useFirstVisit(route: RouteName): boolean {
  const first = route === 'pipeline' && window.location.pathname === '/' && !welcomed()
  useEffect(() => {
    if (!first) return
    window.history.replaceState(null, '', '/welcome') // replace, so Back does not return to `/` and bounce again
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, [first])
  return first
}
