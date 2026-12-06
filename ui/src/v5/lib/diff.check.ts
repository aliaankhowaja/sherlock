// Self-check for diff.ts. Run: npm run check
import assert from 'node:assert/strict'
import { alignSteps, clipSegs, deepEqual, firstDifference, inlineDiff } from './diff.ts'
import type { RunStep } from './model.ts'

let n = 0
const st = (node: string, output: Record<string, unknown> | null, input: Record<string, unknown> = {}, error: string | null = null): RunStep =>
  ({ index: n++, step: 0, node, kind: null, input, changed: [], input_from: [], output, error, duration_ms: null, log: [] })
const run = (...s: [string, Record<string, unknown> | null, Record<string, unknown>?][]) => { n = 0; return s.map((x) => st(...x)) }

// deep equality: nested, key order does not matter, arrays are ordered
assert.ok(deepEqual({ a: 1, b: { c: [1, { d: 2, e: 3 }] } }, { b: { c: [1, { e: 3, d: 2 }] }, a: 1 }))
assert.ok(!deepEqual({ a: [1, 2] }, { a: [2, 1] }))
assert.ok(!deepEqual({ a: 1 }, { a: 1, b: undefined }))
assert.ok(!deepEqual({ a: null }, { a: {} }))
assert.ok(!deepEqual([], {}))

// alignment with a loop: the nth run of `review` is matched with the nth run of `review`
const good = run(['start', { x: 1 }], ['review', { v: 1 }], ['fix', { y: 2 }], ['review', { v: 2 }], ['end', { z: 3 }])
const bad = run(['start', { x: 1 }], ['review', { v: 1 }], ['fix', { y: 2 }], ['review', { v: 9 }], ['review', { v: 9 }], ['end', { z: 3 }])
const pairs = alignSteps(bad, good)
assert.deepEqual(pairs.map((p) => `${p.node}#${p.occurrence}`), ['start#1', 'review#1', 'fix#1', 'review#2', 'review#3', 'end#1'])
assert.deepEqual(pairs.map((p) => p.differs), [false, false, false, true, true, false])
assert.deepEqual(pairs[3].outputKeys, ['v'])
assert.equal(pairs[4].good, undefined) // only in this run

// a step only in the passing run is kept, placed after the step that preceded it there
const skipped = alignSteps(run(['a', { k: 1 }], ['c', { k: 3 }]), run(['a', { k: 1 }], ['b', { k: 2 }], ['c', { k: 3 }]))
assert.deepEqual(skipped.map((p) => p.node), ['a', 'b', 'c'])
assert.equal(skipped[1].failed, undefined)
assert.ok(skipped[1].differs)

// input keys are reported separately from output keys
const inp = alignSteps(run(['a', { o: 1 }, { i: { p: 1, q: 2 } }]), run(['a', { o: 1 }, { i: { q: 2, p: 1 } }, ]))
assert.deepEqual(inp[0].inputKeys, [])
const inp2 = alignSteps(run(['a', { o: 1 }, { i: 1 }]), run(['a', { o: 2 }, { i: 2 }]))
assert.deepEqual([inp2[0].inputKeys, inp2[0].outputKeys], [['i'], ['o']])

// an error counts as an output difference
const err = alignSteps(run(['a', null, {}]).map((s) => ({ ...s, error: 'boom' })), run(['a', { o: 1 }]))
assert.deepEqual(err[0].outputKeys, ['error', 'o'])

// firstDifference
const fd = firstDifference(pairs)!
assert.deepEqual([fd.node, fd.occurrence, fd.step, fd.where, fd.key, fd.failedValue, fd.goodValue], ['review', 2, 3, 'output', 'v', 9, 2])
assert.equal(firstDifference(alignSteps(good, good)), null)
const only = firstDifference(skipped)!
assert.deepEqual([only.node, only.where, only.key], ['b', 'only-good', undefined])
// a step that differs only in input is not the first difference
const inOnly = alignSteps(run(['a', { o: 1 }, { i: 1 }], ['b', { o: 1 }]), run(['a', { o: 1 }, { i: 2 }], ['b', { o: 5 }]))
assert.equal(firstDifference(inOnly)!.node, 'b')

// a passing run with no steps, or only the input, has nothing to differ from
assert.equal(firstDifference(alignSteps(run(['a', { o: 1 }]), [])), null)
assert.equal(firstDifference(alignSteps(run(['__start__', { q: 1 }], ['a', { o: 1 }]), run(['__start__', { q: 1 }]))), null)
// the __start__ input is never the first difference
const startDiff = firstDifference(alignSteps(run(['__start__', { q: 1 }], ['a', { o: 1 }]), run(['__start__', { q: 2 }], ['a', { o: 2 }])))!
assert.equal(startDiff.node, 'a')

// inlineDiff
const text = (s: { text: string; changed: boolean }[]) => s.map((x) => (x.changed ? `[${x.text}]` : x.text)).join('')
assert.deepEqual(inlineDiff('-200', '200'), { a: [{ text: '-', changed: true }, { text: '200', changed: false }], b: [{ text: '', changed: true }, { text: '200', changed: false }] })
assert.equal(text(inlineDiff('total=1200 usd', 'total=1500 usd').a), 'total=1[2]00 usd')
assert.equal(text(inlineDiff('total=1200 usd', 'total=1500 usd').b), 'total=1[5]00 usd')
assert.equal(text(inlineDiff('aaa', 'aaaa').b), 'aaa[a]') // prefix and suffix must not overlap
assert.equal(text(inlineDiff('abab', 'ab').a), 'ab[ab]')
assert.deepEqual(inlineDiff('same', 'same'), { a: [{ text: 'same', changed: false }], b: [{ text: 'same', changed: false }] })
assert.deepEqual(inlineDiff('', 'x').a, [{ text: '', changed: true }])

// clipSegs keeps the highlight when it cuts
assert.equal(text(clipSegs(inlineDiff('total=1200 usd', 'total=1500 usd').a, 4, 9)), 'l=1[2]0')
assert.equal(text(clipSegs(inlineDiff('-200', '200').b, 0, 3)), '[]200') // the empty marker survives a clip

console.log('diff.check: ok')
