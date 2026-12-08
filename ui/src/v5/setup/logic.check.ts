// Self-check for logic.ts. Run: npm run check
import assert from 'node:assert/strict'
import { baselineMode, kindsFromCalls, plain, runLine, runView, runningAgent, slug } from './logic.ts'
import type { CallsView } from '../lib/api.ts'

// run view: node events fill a test, a `test` event closes it, the latest row is current
const ev = [
  { event: 'node', index: 1, total: 2, id: 'a', node: 'x', thread_id: 't1' },
  { event: 'node', index: 1, total: 2, id: 'a', node: 'y', thread_id: 't1' },
  { event: 'test', index: 1, total: 2, id: 'a', outcome: 'pass', thread_id: 't1' },
  { event: 'node', index: 2, total: 2, id: 'b', node: 'x', thread_id: 't2' },
  { event: 'test', index: 2, total: 2, id: 'b', outcome: 'error', thread_id: null },
]
assert.equal(runView(ev, 2).rows[0].state, 'run')
assert.deepEqual(runView(ev, 2).rows[0].nodes, ['x', 'y'])
assert.equal(runView(ev, 3).rows[0].state, 'done')
assert.equal(runView(ev, 5).rows[1].state, 'bad')
assert.equal(runView(ev, 5).rows[1].thread_id, 't2')
assert.equal(runView(ev, 4).current?.id, 'b')
assert.equal(runView([], 0).current, null)
assert.equal(runLine(ev.slice(0, 3)), 'Running tests… 1 of 2')
assert.equal(runLine([]), 'Running tests…')

// the running agent follows the edges from the last finished one
const edges = [{ source: '__start__', target: 'x' }, { source: 'x', target: 'y' }, { source: 'y', target: 'z' }]
assert.equal(runningAgent(['x', 'y', 'z'], edges, []), 'x')
assert.equal(runningAgent(['x', 'y', 'z'], edges, ['x']), 'y')
assert.equal(runningAgent(['x', 'y', 'z'], edges, ['x', 'y', 'z']), null)

// kinds: model calls win over other calls, no calls = code
const call = (llm: boolean) => ({ llm: llm ? {} : null, tool: null }) as never
const views = [{ steps: [{ node: 'x', calls: [call(false), call(true)] }, { node: 'y', calls: [call(false)] }], nodes: {} }] as unknown as CallsView[]
assert.deepEqual(kindsFromCalls(['x', 'y', 'z'], views), { x: 'llm', y: 'tool', z: 'code' })

// baseline: saving is offered in rules mode too; tests with their own expected answers need no saving
assert.equal(baselineMode({ tests: 3, with_expected: 0 }, true, null).isRules, true)
assert.equal(baselineMode({ tests: 3, with_expected: 0 }, true, null).canSave, true)
assert.equal(baselineMode({ tests: 3, with_expected: 0 }, true, 'snap').isRules, false)
assert.equal(baselineMode({ tests: 3, with_expected: 0 }, false, null).isRules, false)
assert.equal(baselineMode({ tests: 3, with_expected: 3 }, true, null).canSave, false)
assert.equal(baselineMode(null, false, null).judged, false)

assert.equal(slug('  Ayesha: AI & DB!  '), 'ayesha-ai-db')
assert.match(plain('refused: wrong X-Sherlock-Token').fix, /Reload/)
assert.match(plain('POST http://127.0.0.1:4101/x failed: io: Connection refused').fix, /langgraph dev/)
assert.match(plain('request failed: 502', true).fix, /sherlock ui/)
console.log('setup logic: ok')
