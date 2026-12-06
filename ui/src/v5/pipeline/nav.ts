import { flushSync } from 'react-dom'
import { navigate } from '../lib/route'

/** Navigate, cross-fading the shared canvas with a view transition where the browser has one. */
export function goTo(path: string) {
  const d = document as Document & { startViewTransition?: (cb: () => void) => unknown }
  if (!d.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return navigate(path)
  d.startViewTransition(() => flushSync(() => navigate(path)))
}
