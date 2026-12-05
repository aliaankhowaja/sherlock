import { useEffect, useState } from 'react'
import { alignSteps, firstDifference, inlineDiff, outOf, pairId, pairStep, textOf, type Pair, type Seg } from './diff'
import type { Diagnosis } from './api'
import Marked from './Marked'
import type { StepsView } from './model'
import { KIND_LABEL } from './terms'
import './compare.css'

const CLIP = 160

const query = () => new URLSearchParams(window.location.search)
function setQuery(name: string, value: string | null) {
  const url = new URL(window.location.href)
  if (value === null) url.searchParams.delete(name)
  else url.searchParams.set(name, value)
  window.history.replaceState(null, '', url)
}

function reveal(id: string | null) {
  const el = id ? document.getElementById(`cmp-${id}`) : null
  el?.scrollIntoView({ block: 'center' })
  el?.focus({ preventScroll: true })
}

/** One value, highlighted where it differs. Long values show a window around the change, with expand. */
function ValueCell({ text, segs, tag, missing }: { text?: string; segs?: Seg[]; tag: 'ins' | 'del'; missing: string }) {
  const [open, setOpen] = useState(false)
  if (text === undefined) return <div className="cmp-v cmp-missing">{missing}</div>
  const long = text.length > CLIP
  return (
    <div className="cmp-v mono">
      <span className={open ? 'cmp-full' : undefined}>
        <Marked segs={segs ?? [{ text, changed: false }]} tag={tag} max={open ? undefined : CLIP} />
      </span>
      {long && (
        <button type="button" className="cmp-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Show less' : `Show all (${text.length} chars)`}
        </button>
      )}
    </div>
  )
}

function KeyRow({ label, g, t, gMissing, tMissing }: { label: string; g?: string; t?: string; gMissing: string; tMissing: string }) {
  const d = g !== undefined && t !== undefined ? inlineDiff(g, t) : null
  return (
    <div className="cmp-key">
      <div className="cmp-k mono">{label}</div>
      <ValueCell text={g} segs={d?.a} tag="del" missing={gMissing} />
      <ValueCell text={t} segs={d?.b} tag="ins" missing={tMissing} />
    </div>
  )
}

function Row({ p, blamed, selected, onSelect }: { p: Pair; blamed: boolean; selected: boolean; onSelect: () => void }) {
  const kind = (p.failed ?? p.good)?.kind
  const only = !p.good ? 'Only in this run' : !p.failed ? 'Only in the passing run' : null
  const one = p.failed ?? p.good
  return (
    <li id={`cmp-${pairId(p)}`} tabIndex={-1} className={`cmp-row${p.differs ? ' is-diff' : ' is-same'}${selected ? ' is-sel' : ''}`}>
      <div className="cmp-head">
        <button type="button" className="cmp-pick" aria-pressed={selected} onClick={onSelect}>
          <span className="cmp-step">step {pairStep(p)}</span>
          <span className="mono cmp-node">{p.node}</span>
          {p.occurrence > 1 && <span className="muted small">run {p.occurrence}</span>}
        </button>
        {kind && <span className="chip-kind">{KIND_LABEL[kind]}</span>}
        {blamed && <span className="cmp-cause">cause</span>}
        {only && <span className="cmp-only">{only}</span>}
        {!p.differs && (
          <span className="muted small">
            same output
            {p.inputKeys.length > 0 && ` · input differs: ${p.inputKeys.join(', ')}`}
          </span>
        )}
      </div>
      {p.differs && p.good && p.failed && (
        <>
          {p.inputKeys.map((k) => (
            <KeyRow key={`i${k}`} label={`input · ${k}`} g={textOf(p.good!.input, k)} t={textOf(p.failed!.input, k)} gMissing="(absent)" tMissing="(absent)" />
          ))}
          {p.outputKeys.map((k) => (
            <KeyRow key={`o${k}`} label={k} g={textOf(outOf(p.good!), k)} t={textOf(outOf(p.failed!), k)} gMissing="(absent)" tMissing="(absent)" />
          ))}
        </>
      )}
      {only && one &&
        Object.keys(outOf(one)).map((k) => (
          <KeyRow
            key={k}
            label={k}
            g={p.good ? textOf(outOf(p.good), k) : undefined}
            t={p.failed ? textOf(outOf(p.failed), k) : undefined}
            gMissing="did not run"
            tMissing="did not run"
          />
        ))}
    </li>
  )
}

function CompareView({ d, fSteps, gSteps }: { d: Diagnosis; fSteps: StepsView['steps']; gSteps: StepsView['steps'] }) {
  const blamed = new Set(d.summary.minimal_sets.flat())
  const pairs = alignSteps(fSteps, gSteps)
  const first = firstDifference(pairs)
  const [all, setAll] = useState(() => query().get('all') === '1')
  const [sel, setSel] = useState<string | null>(() => query().get('step'))

  // A link elsewhere on the page (the cause card) can change the URL; follow it.
  useEffect(() => {
    reveal(query().get('step'))
    const sync = () => {
      setSel(query().get('step'))
      setAll(query().get('all') === '1')
      requestAnimationFrame(() => reveal(query().get('step')))
    }
    window.addEventListener('popstate', sync)
    return () => window.removeEventListener('popstate', sync)
  }, [])

  const select = (id: string | null) => {
    setSel(id)
    setQuery('step', id)
  }
  const toggle = (on: boolean) => {
    setAll(!on)
    setQuery('all', on ? null : '1')
  }
  const shown = all ? pairs : pairs.filter((p) => p.differs || pairId(p) === sel)
  const diffCount = pairs.filter((p) => p.differs).length

  let banner
  if (!first) {
    banner = <p>The recorded outputs are the same as the passing run at every step.</p>
  } else {
    const at = (
      <>
        <b className="mono">{first.node}</b> (step {first.step}
        {first.occurrence > 1 && `, run ${first.occurrence}`})
      </>
    )
    if (first.where === 'only-failed') banner = <p>The runs first differ at {at}: it ran in this run but not in the passing run.</p>
    else if (first.where === 'only-good') banner = <p>The runs first differ at {at}: it ran in the passing run but not in this run.</p>
    else {
      const g = first.goodValue === undefined ? undefined : JSON.stringify(first.goodValue)
      const t = first.failedValue === undefined ? undefined : JSON.stringify(first.failedValue)
      const df = g !== undefined && t !== undefined ? inlineDiff(g, t) : null
      const val = (s: string | undefined, segs: Seg[] | undefined, tag: 'ins' | 'del') =>
        s === undefined ? <span className="muted">absent</span> : <span className="mono cmp-bval"><Marked segs={segs ?? [{ text: s, changed: false }]} tag={tag} max={72} /></span>
      banner = first.key === 'error' && g === undefined ? (
        <p>The runs first differ at {at}: it raised {val(t, df?.b, 'ins')} in this run and ran fine in the passing run.</p>
      ) : (
        <p>
          The runs first differ at {at}: <span className="mono">{first.key}</span> was {val(g, df?.a, 'del')} in the passing run and {val(t, df?.b, 'ins')} in this run.
        </p>
      )
    }
  }

  return (
    <div className="cmp">
      <div className="cmp-banner" role="status">
        {banner}
        {first && (
          <button type="button" className="cmp-jump" onClick={() => { select(pairId(first.pair)); reveal(pairId(first.pair)) }}>
            Jump to it
          </button>
        )}
      </div>
      <div className="cmp-bar">
        <label className="cmp-toggle">
          <input type="checkbox" checked={!all} onChange={(e) => toggle(e.target.checked)} /> Only differences
        </label>
        <span className="muted small" aria-live="polite">
          Showing {shown.length} of {pairs.length} steps{all && ` · ${diffCount} differ`}
        </span>
      </div>
      <div className="cmp-cols" aria-hidden="true">
        <span>Passing run</span>
        <span>This run</span>
      </div>
      <ol className="cmp-list" aria-label="Steps of both runs, aligned">
        {shown.map((p) => (
          <Row key={pairId(p)} p={p} blamed={blamed.has(p.node)} selected={pairId(p) === sel} onSelect={() => select(pairId(p) === sel ? null : pairId(p))} />
        ))}
        {shown.length === 0 && <li className="muted">No steps to show.</li>}
      </ol>
    </div>
  )
}

/** The failed run beside the passing run, aligned step by step, with the first difference called out. */
export default function Compare({ d, fRun, gRun, fError, gError }: { d: Diagnosis; fRun: StepsView | null; gRun: StepsView | null; fError: string | null; gError: string | null }) {
  if (!d.artifact.known_good_source?.thread_id) return <p className="muted">There is no passing run to compare with.</p>
  const error = fError ?? gError
  if (error) return <p className="error-line" role="alert">{error}</p>
  if (!fRun || !gRun) return <p className="muted">Loading both runs…</p>
  return <CompareView d={d} fSteps={fRun.steps} gSteps={gRun.steps} />
}
