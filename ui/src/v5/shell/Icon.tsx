// Icon and status marks. Class names `i sm xs` come from styles/app.css; the set itself is in icons.ts.
import { IC, type IconName } from './icons'

export function Icon({ name, size, className = '' }: { name: IconName; size?: 'sm' | 'xs'; className?: string }) {
  return <svg className={`i ${size ?? ''} ${className}`.trim()} viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: IC[name] }} />
}

/** Run/test status mark (prototype `statusIcon`): fail, pass, ref (needs a correct reference), unknown (can't tell). */
export function StatusIcon({ s }: { s: 'fail' | 'pass' | 'ref' | 'unknown' }) {
  const t = { fail: ['var(--cause)', 'Failed'], pass: ['var(--ok)', 'Passing'], ref: ['var(--changed)', 'Needs a correct reference'], unknown: ['var(--unknown)', "Can't tell"] }[s]
  return (
    <span className="st" style={{ color: t[0] }} title={t[1]}>
      <svg viewBox="0 0 16 16">
        {s === 'ref' ? (
          <>
            <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2.6 2" />
            <circle cx="8" cy="8" r="1.4" fill="currentColor" />
          </>
        ) : (
          <>
            <circle cx="8" cy="8" r="6.5" fill="currentColor" opacity=".16" />
            <path
              d={s === 'fail' ? 'M5.6 5.6l4.8 4.8M10.4 5.6l-4.8 4.8' : s === 'pass' ? 'M5.2 8.2l1.9 1.9 3.7-4' : 'M8 4.8v4M8 11v.2'}
              stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round"
            />
          </>
        )}
      </svg>
    </span>
  )
}
