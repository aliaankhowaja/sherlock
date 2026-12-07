// Self-check: the contract's prune sample (with `unprotected`) has the shape the Recordings dialog reads. Run: npm run check
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { PrunePlan } from './api.ts'

const plan: PrunePlan = JSON.parse(readFileSync(new URL('../../../../contract/samples/prune.json', import.meta.url), 'utf8'))
assert.ok(plan.unprotected && plan.unprotected.runs.length > 0 && plan.unprotected.reason.length > 0)
assert.ok(plan.unprotected.runs.every((r) => plan.removed.runs.includes(r)), 'unprotected runs are a subset of the runs to delete')
