// Continuity on Back (Siddharth, 21 Dec): each history step keeps its own view.   node tests/back/back-state.test.mjs
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { tokenFor, trackEntry, entryGet, entrySet, isReturning, previousPath, _resetForTest, entryAll, seedEntry, pageKey, cameFrom, stepBefore, stepsBackTo, nameStep, markGlance } from '../../src/lib/backState.ts'

const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), get length() { return m.size }, key: (i) => [...m.keys()][i] ?? null } }
const s = mem()
const go = (key, nav, path, idx) => trackEntry(key, nav, path, idx, s)

// a fresh page load (typed address), then Home -> Bookings -> DSR view -> a booking
_resetForTest()
const home = go('default', 'POP', '/home', 0)
const list = go('k1', 'PUSH', '/freight', 1)
assert.ok(!isReturning(), 'Bookings opened fresh is not a return')
entrySet('t2-bookings-state', { view: 'dsr' }, list, s)
const booking = go('k2', 'PUSH', '/freight/abc', 2)
assert.notEqual(booking.split('|')[0], list.split('|')[0], 'the booking is its own history step')
assert.equal(previousPath(), '/freight', 'the step before the booking is the Bookings list')

// Back: the same step comes back with its DSR view
const back = go('k1', 'POP', '/freight', 1)
assert.equal(back, list, 'Back lands on the same step')
assert.ok(isReturning(), 'Back is a return')
assert.deepEqual(entryGet('t2-bookings-state', back, s), { view: 'dsr' }, 'the DSR view comes back')

// a filter written into the address (replace) stays on the same step
const replaced = go('k1b', 'REPLACE', '/freight', 1)
assert.equal(replaced, list, 'a replace keeps the step and its view')

// opening another booking from there and coming back still finds the DSR
go('k3', 'PUSH', '/freight/def', 2)
assert.ok(!isReturning(), 'a new booking is a new step')
assert.equal(go('k1b', 'POP', '/freight', 1), list, 'Back again: same step')
assert.deepEqual(entryGet('t2-bookings-state', list, s), { view: 'dsr' })

// opening Bookings fresh from the menu is a new step: it starts on the default view
const fresh = go('k4', 'PUSH', '/freight', 2)
assert.notEqual(fresh, list, 'a fresh open is a new step')
assert.ok(!isReturning(), 'a fresh open is not a return')
assert.equal(entryGet('t2-bookings-state', fresh, s), undefined, 'a fresh open has nothing kept: default view')

// Back to Home from the list it was opened from
assert.equal(go('default', 'POP', '/home', 0), home, 'Home keeps its own step')

// a reload of the Bookings step (memory gone, this tab's storage kept)
_resetForTest()
assert.equal(tokenFor('k1b', 'POP', 1, s, 'reload'), list.split('|')[0], 'a reload keeps the step')
_resetForTest()
assert.equal(trackEntry('k1b', 'POP', '/freight', 1, s), list)
assert.ok(isReturning(), 'a reload is a return')
assert.equal(previousPath(), '/home', 'after a reload the step this list was opened from is still known')

// a typed address in the same tab is a new start even at a position used before
_resetForTest()
assert.notEqual(tokenFor('default', 'POP', 0, s, 'navigate'), home.split('|')[0], 'a typed address starts fresh')

// the shell no longer drops the filters on Back (Ameya 19 Dec rule replaced)
const layout = fs.readFileSync('src/components/layout/Layout.tsx', 'utf8')
assert.ok(!/withoutFilters/.test(layout), 'Layout does not strip filters on Back')
assert.ok(/trackEntry\(/.test(layout) && /useBackScroll\(/.test(layout), 'Layout tracks the step and puts the scroll back')
// the RKS Bookings list keeps its view (DSR included) per step
const ops = fs.readFileSync('src/components/ops/OpsBookings.tsx', 'utf8')
assert.ok(/entrySet\(SESSION_KEY, \{ view, filters, sort, scope, docsOnly, q \}\)/.test(ops), 'Bookings keeps view, filters, sort, Show, Docs and the search per step')
// booking pages go back with history when they came from the list
for (const f of ['src/components/rks-booking/BookingHeader.tsx', 'src/components/kinetic/KlBookingHeader.tsx', 'src/pages/cfs/CfsJobOrderPage.tsx']) {
  assert.ok(/<BackLink /.test(fs.readFileSync(f, 'utf8')), `${f}: the way back to the list uses BackLink`)
}
// My Views: a saved view opens on a new step with its filters already there, over any page, and Back leaves it
{
  const m = mem(), step = (key, nav, path, idx) => trackEntry(key, nav, path, idx, m)
  _resetForTest()
  const plain = step('a', 'POP', '/nvocc', 0)
  assert.equal(pageKey(plain, '/nvocc', false), '/nvocc')
  entrySet('nvocc.find', 'nhava', plain, m); entrySet('nvocc.dir', 'import', plain, m)
  assert.deepEqual(entryAll(plain, m), { 'nvocc.find': 'nhava', 'nvocc.dir': 'import' }, 'everything the page keeps is in the view')
  const kept = entryAll(plain, m); entrySet('nvocc.find', '', plain, m)
  const view = step('b', 'PUSH', '/nvocc', 1)
  assert.ok(seedEntry(kept, view, m)); assert.ok(isReturning(), 'the page opens as if the person came back to it')
  assert.equal(entryGet('nvocc.find', view, m), 'nhava')
  assert.notEqual(pageKey(view, '/nvocc', true), '/nvocc', 'the same page is made afresh')
  entrySet('nvocc.find', 'mundra', view, m) // the filter is changed while the view is open
  assert.equal(step('a', 'POP', '/nvocc', 0), plain); assert.equal(pageKey(plain, '/nvocc', false), '/nvocc', 'Back makes the first page again')
  assert.equal(entryGet('nvocc.find', plain, m), '', 'as it was left')
  assert.equal(step('b', 'POP', '/nvocc', 1), view); assert.ok(!seedEntry(kept, view, m), 'Forward shows what was left, not the saved filters again')
  assert.equal(entryGet('nvocc.find', view, m), 'mundra')
}
// January, change 13: the Back link says which page it goes to, and goes to that very page
{
  const m = mem(), on = (key, nav, path, idx, name) => { trackEntry(key, nav, path, idx, m); if (name) nameStep(name, m) }
  _resetForTest()
  on('default', 'POP', '/home', 0, 'Home')
  on('a1', 'PUSH', '/money', 1, 'Money')
  on('a2', 'PUSH', '/freight/x', 2, 'Booking'); markGlance(m)
  assert.equal(cameFrom().name, 'Money', 'a booking opened from Money goes back to Money, not to the list')
  on('a3', 'PUSH', '/freight/x', 3, 'Booking')
  assert.ok(cameFrom().glance && cameFrom().path === '/freight/x', 'the full booking goes back to the short page of the same booking')
  on('a4', 'PUSH', '/freight/x', 4, 'Booking')
  assert.ok(cameFrom().glance, 'another tab of the full booking still goes back to the short page')
  assert.equal(stepsBackTo('/money'), 3, 'how many steps back Money is')
  _resetForTest(); trackEntry('a4', 'POP', '/freight/x', 4, m)
  assert.ok(cameFrom().glance, 'the same after a reload')
  _resetForTest()
  const n = mem(), at = (key, nav, path, idx, name) => { trackEntry(key, nav, path, idx, n); if (name) nameStep(name, n) }
  at('default', 'POP', '/freight', 0, 'Bookings')
  assert.equal(cameFrom(), null, 'a page opened by its address has nowhere to go back to')
  at('b1', 'PUSH', '/freight/new', 1, 'New booking')
  at('b2', 'PUSH', '/freight/y', 2, 'Booking')
  assert.equal(cameFrom().name, 'Bookings', 'a finished form is passed over')
  assert.equal(stepBefore().path, '/freight/new')
}

console.log('PASS back-state: each history step keeps its own view')
