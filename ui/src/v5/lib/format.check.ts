// Self-check for format.ts. Run: npm run check
import assert from 'node:assert/strict'
import { shortSha } from './format.ts'

assert.equal(shortSha('0123456789abcdef'), '0123456')
assert.equal(shortSha(null), '–')
console.log('format: ok')
