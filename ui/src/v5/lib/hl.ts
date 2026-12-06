// Port of the prototype's highlight.js: hl(code, lang) -> HTML with `tk-*` spans (colours in styles/highlight.css).
// shortcut: regex tokens, no parser (a triple-quoted string split across rendered lines loses its colour); swap for Shiki if that matters.
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

const RE: Record<string, RegExp> = {
  python: /(?<com>#[^\n]*)|(?<str>(?:\b[rbfu]{1,2})?(?:"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'))|(?<dec>@[\w.]+)|(?<kw>\b(?:def|return|async|await|for|in|if|elif|else|while|import|from|as|with|class|lambda|and|or|not|is|try|except|finally|raise|yield|pass|assert|global)\b)|(?<lit>\b(?:None|True|False|self)\b)|(?<num>\b\d+(?:\.\d+)?\b)|(?<fn>\b[A-Za-z_]\w*(?=\())/g,
  json: /(?<key>"(?:\\.|[^"\\\n])*"(?=\s*:))|(?<str>"(?:\\.|[^"\\\n])*")|(?<lit>\b(?:true|false|null)\b)|(?<num>-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|(?<pun>[{}[\],:])/g,
  shell: /(?<com>(?:^|(?<=\s))#[^\n]*)|(?<str>"(?:\\.|[^"\\])*"|'[^']*')|(?<pun>^\$|(?<=\s)(?:&&|\||>))|(?<key>(?<=\s)--?[\w-]+)|(?<fn>(?<=^|\n|\$ |&& |\| )[\w./-]+)/gm,
  yaml: /(?<com>#[^\n]*)|(?<str>"(?:\\.|[^"\\\n])*"|'[^'\n]*')|(?<key>[\w-]+(?=\s*:))|(?<lit>\b(?:true|false|null)\b)|(?<num>-?\b\d+(?:\.\d+)?\b)|(?<pun>[{}[\],:])/g,
  csv: /(?<str>"(?:""|[^"])*")|(?<pun>,)|(?<num>(?<=^|,)-?\d+(?:\.\d+)?(?=,|$))/g,
}
const ALIAS: Record<string, string> = { py: 'python', yml: 'yaml', jsonl: 'json', sh: 'shell', bash: 'shell', console: 'shell' }

function tok(code: string, re: RegExp): string {
  let out = ''
  let i = 0
  for (const m of code.matchAll(re)) {
    const kind = Object.keys(m.groups!).find((k) => m.groups![k] !== undefined)
    out += `${esc(code.slice(i, m.index))}<span class="tk-${kind}">${esc(m[0])}</span>`
    i = m.index + m[0].length
  }
  return out + esc(code.slice(i))
}

/** CSV header row gets the key colour; separators and quoted fields keep their own. */
const csv = (code: string) => code.split('\n').map((l, n) => (n ? tok(l, RE.csv) : `<span class="tk-key">${tok(l, RE.csv)}</span>`)).join('\n')

/** Highlight `code` as `lang` (python, json/jsonl, shell, csv, yaml). Unknown languages come back escaped, uncoloured. */
export function hl(code: unknown, lang: string): string {
  const l = ALIAS[lang] ?? lang
  const c = String(code)
  return l === 'csv' ? csv(c) : RE[l] ? tok(c, RE[l]) : esc(c)
}
