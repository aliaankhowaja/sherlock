import type { NodeStatus, Summary, Trial } from './api'

/** Plain-language labels for the verified node statuses. The colour never says more than this. */
export const STATUS_LABEL: Record<NodeStatus, string> = {
  culprit: 'Caused the failure',
  cleared: 'Not needed',
  unverified: 'Not tested',
  abstained: 'Cannot say',
}

/** Kinds of agent, as the pipeline records them. */
export const KIND_LABEL: Record<string, string> = {
  deterministic: 'Code',
  llm: 'LLM call',
  tool: 'Tool call',
}

/** Strip internal spec references such as "(FR-K1)" or "(spec 4.4, secondary path)" from engine text. */
export function plain(text: string): string {
  return text
    .replace(/\s*\((?:FR-[A-Z0-9, -]+|spec [0-9.]+[^)]*)\)/g, '')
    .replaceAll('to known-good', 'to the passing run')
    .replaceAll('known-good', 'passing-run')
}

/** One clause an operator can scan. Drops the restored-name prefix and the pasted check. */
export function trialWhy(reason: string): string {
  const text = plain(reason).trim()
  if (text.includes(' does not fix the check')) return 'does not fix the check'
  if (/^restoring .+ makes the check pass$/.test(text)) return 'makes the check pass'
  const stop = text.search(/[.](\s|$)/)
  const sentence = stop === -1 ? text : text.slice(0, stop + 1)
  return sentence.length <= 120 ? sentence : `${sentence.slice(0, 117).trimEnd()}…`
}

export const TRIAL_LABEL: Record<Trial['label'], string> = {
  fixes: 'Fixes the run',
  partly_helps: 'Partly helps',
  does_not_help: 'Does not help',
  cannot_say: 'Cannot say',
}

/** Alternatives are separated by "or"; agents inside one set are needed together ("+"). */
export function setText(sets: string[][]): string {
  return sets.map((s) => s.join(' + ')).join(' or ')
}

/** Short phrases for the engine's reason codes; used when Sherlock cannot say. */
const REASON_PHRASE: Record<string, string> = {
  unrecorded_call: 'a call the replay needed was not recorded, so no fix could be tested honestly',
  cannot_test: 'no group of agents could be tested honestly',
  budget_exhausted: 'the replay budget ran out first',
  no_known_good: 'there was no passing run to compare with',
  no_candidates: 'no agent could be given different behaviour',
  cutoff: 'no fix fits within the size limit',
  not_fixable: 'restoring every agent still fails',
  already_passes: 'this run already passes its check',
  no_history: 'the run has no recorded steps',
  no_check: 'nothing says what a right answer looks like',
  path_check_failed: 'the named suspect is not on the recorded path',
  interrupt_unsupported: 'the run was interrupted',
  sources_disagree: 'the passing runs disagree',
  cannot_attribute: 'a difference could not be tied to one agent',
}

/** Why Sherlock cannot say, in plain words. */
export function reasonPhrase(s: Summary): string {
  return (s.reason_code && REASON_PHRASE[s.reason_code]) || plain(s.reason)
}

/** The cause in one plain sentence. Same rules as `cause_sentence` in crates/cli/src/main.rs. */
export function causeSentence(s: Summary): string {
  const sets = s.minimal_sets
  if (s.status !== 'found' || sets.length === 0) return `Cannot say: ${reasonPhrase(s)}`
  let text: string
  if (sets.length > 1) {
    text = `There are ${sets.length} separate fixes; any one of them makes this run pass: ${sets.map((x) => `restore ${x.join(' + ')}`).join('; or ')}.`
  } else {
    const [set] = sets
    const last = set[set.length - 1]
    if (set.length === 1) text = `${last} caused the failure. Restoring its behaviour from the passing run makes this run pass.`
    else if (set.length === 2) text = `${set[0]} and ${last} both caused the failure. If both of them had behaved as in the passing run, this run would pass; either one alone is not enough.`
    else text = `${set.slice(0, -1).join(', ')} and ${last} all caused the failure. If all of them had behaved as in the passing run, this run would pass; any one alone is not enough.`
  }
  return s.complete ? text : `${text} The search was incomplete, so there may be more.`
}

/** A failed check, as what the answer should have looked like. Returns the plain lead and the quoted text. */
export function expectation(reason: string): { lead: string; quoted: string } {
  const opposite = reason.startsWith('expected the opposite: ')
  const r = opposite ? reason.slice('expected the opposite: '.length) : reason
  const m = /^output (does not contain|contains) ('[\s\S]*')$/.exec(r)
  if (!m) return { lead: plain(reason), quoted: '' }
  const shouldContain = (m[1] === 'does not contain') !== opposite
  return { lead: shouldContain ? 'The output should contain' : 'The output should not contain', quoted: m[2] }
}
