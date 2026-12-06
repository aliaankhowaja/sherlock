import { hl } from '../lib/hl'

/** Syntax-coloured code or data. `lang`: python, json (also jsonl), shell, csv. */
export function Code({ code, lang, className = 'json' }: { code: unknown; lang: string; className?: string }) {
  return <pre className={className} dangerouslySetInnerHTML={{ __html: hl(code, lang) }} />
}
