// Small display pieces shared by the drawer, the replay inspector and the dock. Class names come from styles/app.css.
import type { ReactNode } from 'react'
import { deepEqual } from '../../lib/diff'
import { diffPaths, fmtV, isLong, lineDiff, type Change, type View } from './util'
import type { Data } from '../../lib/model'
import { hl } from '../../lib/hl'
import { Icon } from '../../shell/Icon'
import { Code } from '../../shell/Code'

/** One value: objects as coloured JSON, long text as prose, short values as mono. */
export function Val({ v }: { v: unknown }) {
  if (v && typeof v === 'object') return <Code code={JSON.stringify(v, null, 2)} lang="json" />
  return <span className={isLong(v) ? 'prose' : 'mono'}>{fmtV(v)}</span>
}

/** Whole words of `b` that are not in `a` get marked; no strike-through fragments. Falls back to plain text on huge inputs. */
function wordMarks(a: string, b: string): ReactNode {
  const A = a.split(/(\s+)/), B = b.split(/(\s+)/), n = A.length, m = B.length
  if (n * m > 90000) return b
  const dp = Array.from({ length: n + 1 }, () => new Int16Array(m + 1))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
  const out: ReactNode[] = []
  let i = 0, j = 0
  while (j < m) {
    if (i < n && A[i] === B[j]) { out.push(B[j]); i++; j++ }
    else if (i < n && dp[i + 1][j] >= dp[i][j + 1]) i++
    else { out.push(/\S/.test(B[j]) ? <mark key={j}>{B[j]}</mark> : B[j]); j++ }
  }
  return out
}

/** One changed value: `old -> new` when short, was / now blocks when long. `old` is the passing run's. */
export function DiffRow({ c, labels = ['Passing run', 'This run'] }: { c: Change; labels?: [string, string] }) {
  const o = fmtV(c.old), n = fmtV(c.new)
  if (!isLong(c.old) && !isLong(c.new)) {
    return <div className="dr">{c.path ? <span className="k mono">{c.path}</span> : null}<span className="v mono"><span className="old">{o}</span><span className="arr">→</span><span className="new">{n}</span></span></div>
  }
  return (
    <div className="dr long">
      {c.path ? <span className="k mono">{c.path}</span> : null}
      <div className="whole">
        <div className="was"><span className="wl">{labels[0]}</span>{o}</div>
        <div className="now"><span className="wl">{labels[1]}</span>{wordMarks(o, n)}</div>
      </div>
    </div>
  )
}

/**
 * Key/value rows of one state map. `mine` = this run, `passing` = the passing run (null = not available).
 * In `diff` mode the keys that differ show as per-value changes and the rest stay dim.
 */
export function KvRows({ mine, passing, mode, changed = [], from }: { mine: Data | null; passing?: Data | null; mode: View; changed?: string[]; from?: Record<string, string> }) {
  const shown = mode === 'passing' ? passing : mine
  const keys = mode === 'diff' ? [...new Set([...Object.keys(mine ?? {}), ...Object.keys(passing ?? {})])] : Object.keys(shown ?? {})
  if (!keys.length) return <div className="dim">{shown === null ? 'The agent did not run in this run.' : 'Nothing recorded.'}</div>
  return (
    <>
      {keys.map((k) => {
        if (mode === 'diff' && !deepEqual(mine?.[k], passing?.[k])) {
          return diffPaths(passing?.[k], mine?.[k], k).map((c) => <DiffRow key={`${k}:${c.path}`} c={c} />)
        }
        const v = mode === 'passing' ? passing?.[k] : mine?.[k]
        const cls = mode === 'diff' ? 'same' : mode === 'this' && changed.includes(k) ? 'chg' : ''
        return (
          <div key={k} className={`kvr ${cls}`}>
            <span className="k mono" title={from?.[k] ? `from ${from[k]}` : undefined}>{k}</span>
            <div className="v"><Val v={v} /></div>
          </div>
        )
      })}
    </>
  )
}

/** Python source with line numbers, coloured. */
export function CodeBlock({ src, line }: { src: string; line: number }) {
  const html = src.replace(/\n$/, '').split('\n').map((l, i) => `<span class="ln">${line + i}</span>${hl(l, 'python')}`).join('\n')
  return <pre className="code" dangerouslySetInnerHTML={{ __html: html }} />
}

/** Code diff, passing run -> this run. */
export function CodeDiff({ passing, mine, line }: { passing: string; mine: string; line: number }) {
  let n = line
  const rows = lineDiff(passing.replace(/\n$/, '').split('\n'), mine.replace(/\n$/, '').split('\n'))
  return (
    <pre className="code diff">
      {rows.map(([op, l], i) => (
        <span key={i} className={`cl ${op === '+' ? 'add' : op === '-' ? 'del' : ''}`}>
          <span className="ln">{op === '+' ? '' : n++}</span>
          <span className="op">{op === ' ' ? '' : op}</span>
          <span dangerouslySetInnerHTML={{ __html: hl(l, 'python') }} />
        </span>
      ))}
    </pre>
  )
}

/** A folded block of the Agent column: label, one-line meta, Changed/Same chip. */
export function Su({ label, meta, changed, open = true, children }: { label: string; meta?: ReactNode; changed?: boolean | null; open?: boolean; children: ReactNode }) {
  return (
    <details className="su" open={open}>
      <summary>
        <Icon name="chev" size="xs" className="chev" />
        <span className="sl">{label}</span>
        <span className="sm mono">{meta}</span>
        {changed === null || changed === undefined ? null : changed ? <span className="chip changed">Changed</span> : <span className="chip">Same</span>}
      </summary>
      <div className="sb">{children}</div>
    </details>
  )
}

/** A labelled field of the Agent column. */
export function Field({ k, children }: { k: string; children: ReactNode }) {
  return <div className="af"><div className="afk">{k}</div><div className="afv">{children}</div></div>
}
