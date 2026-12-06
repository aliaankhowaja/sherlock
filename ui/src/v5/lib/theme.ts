import { useSyncExternalStore } from 'react'

export type Theme = 'light' | 'dark'
const KEY = 'sherlock-theme'
const EVENT = 'sherlock:theme'
const root = document.documentElement

/** Light is the default for everyone; the OS setting is ignored. Only an explicit saved choice gives dark. */
export const getTheme = (): Theme => (root.dataset.theme === 'dark' ? 'dark' : 'light')

export function setTheme(t: Theme) {
  try {
    localStorage.setItem(KEY, t)
  } catch {
    /* private mode: the choice just does not persist */
  }
  if (t === getTheme()) return
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    root.classList.add('theme-fade')
    setTimeout(() => root.classList.remove('theme-fade'), 300)
  }
  root.dataset.theme = t
  window.dispatchEvent(new Event(EVENT))
}

export function useTheme(): [Theme, (t: Theme) => void] {
  const t = useSyncExternalStore(
    (cb) => {
      window.addEventListener(EVENT, cb)
      return () => window.removeEventListener(EVENT, cb)
    },
    getTheme,
  )
  return [t, setTheme]
}
