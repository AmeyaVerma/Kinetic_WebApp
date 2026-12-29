// When leaving asks first (src/lib/leaveGuard.ts).   node tests/ui/leave-guard.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { build } from 'rolldown'
const { output } = await build({ input: 'src/lib/leaveGuard.ts', write: false, external: [], platform: 'node', logLevel: 'silent', output: { format: 'esm' } })
const { guardFor, questionFor, stepBack } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
const g = (dirty, search) => ({ dirty: () => dirty, text: () => `q-${search ?? 'page'}`, search })
const A = { path: '/freight/1', search: '?tab=shipment' }, B = { path: '/home', search: '' }, TAB = { path: '/freight/1', search: '?tab=container' }
assert.equal(questionFor([g(false)], A, B, 'app'), null, 'nothing typed: no question')
for (const how of ['link', 'back', 'app']) assert.equal(questionFor([g(true)], A, B, how), 'q-page', 'another page asks')
for (const how of ['link', 'back', 'app']) assert.equal(questionFor([g(true)], A, TAB, how), null, 'a tab of the same booking does not ask')
assert.equal(questionFor([g(true, 'links')], A, TAB, 'link'), 'q-links'); assert.equal(questionFor([g(true, 'links')], A, TAB, 'back'), 'q-links'); assert.equal(questionFor([g(true, 'links')], A, TAB, 'app'), null)
assert.equal(questionFor([g(true, 'all')], A, TAB, 'app'), 'q-all', 'a form that goes with the address asks for any change of it')
assert.equal(questionFor([g(true, 'all')], A, A, 'link'), null, 'the same address is no move')
assert.equal(questionFor([g(false), g(true), g(true, 'all')], A, B, 'link'), 'q-page', 'one question, however many forms')
// a form with its own rule and its own window (the invoice, components/invoicing/LeaveAsk)
const hold = () => {}, own = { ...g(true, (a, b, how) => how !== 'app' || b.search.includes('tab=container')), hold }
assert.equal(guardFor([own], A, TAB, 'app')?.hold, hold); assert.equal(guardFor([own], A, { ...A, search: '?tab=shipment&q=1' }, 'app'), null, 'a filter in the address does not ask')
assert.equal(guardFor([own], A, { ...A, search: '?tab=shipment&q=1' }, 'link'), own); assert.equal(guardFor([own], A, B, 'app'), own)
assert.equal(guardFor([own], A, A, 'back'), own, 'Back over the step the form added itself: same address, and the form goes'); assert.equal(guardFor([own], A, A, 'link'), null)
for (const x of [undefined, 'links', 'all']) assert.equal(guardFor([g(true, x)], A, A, 'back'), null, 'a form that stays on its address is not asked')
assert.equal(stepBack(5, 4), 1); assert.equal(stepBack(4, 5), -1); assert.equal(stepBack(5, 3), 2); assert.equal(stepBack(undefined, 3), 1)
assert.ok(/import '\.\/lib\/leaveGuard'/.test(readFileSync('src/main.tsx', 'utf8')), 'main.tsx loads the guard before the router, or Back is not asked')
console.log('leaving a form: passed')
