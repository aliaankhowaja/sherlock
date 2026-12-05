import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'

export interface TabDef {
  id: string
  label: string
  render: () => ReactNode
}

/** The selected tab lives in the URL (`?tab=proof`) so a link opens the same tab. */
function fromUrl(ids: string[]): string {
  const t = new URLSearchParams(window.location.search).get('tab')
  return t && ids.includes(t) ? t : ids[0]
}

/** Accessible tabs (arrow keys, Home, End). Adding a tab is one more entry in `tabs`. */
export default function Tabs({ tabs, label }: { tabs: TabDef[]; label: string }) {
  const ids = tabs.map((t) => t.id)
  const [current, setCurrent] = useState(() => fromUrl(ids))
  const buttons = useRef<(HTMLButtonElement | null)[]>([])

  // A link elsewhere on the page can change `?tab=` (pushState + popstate); the back button does too.
  const idList = ids.join()
  useEffect(() => {
    const sync = () => setCurrent(fromUrl(idList.split(',')))
    window.addEventListener('popstate', sync)
    return () => window.removeEventListener('popstate', sync)
  }, [idList])

  const select = (id: string) => {
    setCurrent(id)
    const url = new URL(window.location.href)
    if (id === ids[0]) url.searchParams.delete('tab')
    else url.searchParams.set('tab', id)
    window.history.replaceState(null, '', url)
  }
  const onKey = (e: KeyboardEvent, i: number) => {
    const to = { ArrowRight: (i + 1) % tabs.length, ArrowLeft: (i - 1 + tabs.length) % tabs.length, Home: 0, End: tabs.length - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    select(ids[to])
    buttons.current[to]?.focus()
  }
  const active = tabs.find((t) => t.id === current) ?? tabs[0]
  return (
    <section className="tabs">
      <div role="tablist" aria-label={label} className="tablist" data-noshare>
        {tabs.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => { buttons.current[i] = el }}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={t.id === active.id}
            aria-controls={`panel-${t.id}`}
            tabIndex={t.id === active.id ? 0 : -1}
            onClick={() => select(t.id)}
            onKeyDown={(e) => onKey(e, i)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${active.id}`} aria-labelledby={`tab-${active.id}`} tabIndex={0} className="tabpanel">
        {active.render()}
      </div>
    </section>
  )
}
