import { useSyncExternalStore } from 'react'
import { api, errorText, type Team } from './api'

// The team (LangGraph assistant) every screen works on. Loaded once; the choice persists in localStorage.
const KEY = 'sherlock-team'
interface State {
  teams: Team[] | null
  error: string | null
  selected: string | null
}
let state: State = { teams: null, error: null, selected: null }
let started = false
const subs = new Set<() => void>()
const set = (s: Partial<State>) => {
  state = { ...state, ...s }
  subs.forEach((f) => f())
}

function load() {
  if (started) return
  started = true
  api
    .teams()
    .then((teams) => {
      let saved: string | null = null
      try {
        saved = localStorage.getItem(KEY)
      } catch {
        /* no storage */
      }
      set({ teams, error: null, selected: teams.find((t) => t.assistant_id === saved)?.assistant_id ?? teams[0]?.assistant_id ?? null })
    })
    .catch((e) => {
      started = false // try again on the next mount
      set({ error: errorText(e) })
    })
}

function subscribe(cb: () => void) {
  subs.add(cb)
  load()
  return () => subs.delete(cb)
}

export interface TeamState {
  teams: Team[] | null
  error: string | null
  /** The selected team, or null while loading / when the server has none. */
  team: Team | null
  setTeam: (assistantId: string) => void
}

const setTeam = (id: string) => {
  try {
    localStorage.setItem(KEY, id)
  } catch {
    /* no storage */
  }
  set({ selected: id })
}

export function useTeam(): TeamState {
  const s = useSyncExternalStore(subscribe, () => state)
  return { teams: s.teams, error: s.error, team: s.teams?.find((t) => t.assistant_id === s.selected) ?? null, setTeam }
}
