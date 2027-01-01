// "Who to call today": the rhythm of each customer, who is left out, and the order.
import assert from 'node:assert/strict'
import { nameKey, rhythm, sailings, turns } from '../../src/lib/whoToCall.ts'
const T = '2027-01-01', s = (name, sailed, boxes = 1) => ({ party_id: name, name, sailed, boxes, lanes: [], person: null, phone: null, email: null })
const c = (company, p = {}) => ({ id: 'c-' + company, company, last_called: null, last_texted: null, next_call: null, ...p })
assert.deepEqual(sailings(['2026-12-05', '2026-12-01', '2026-12-03', '2026-12-20']), ['2026-12-01', '2026-12-05', '2026-12-20'])
// 10 days apart: due after 10, quiet after 17
const ten = (last) => { const d = Date.parse(last); return [30, 20, 10, 0].map((n) => new Date(d - n * 86400000).toISOString().slice(0, 10)) }
assert.equal(rhythm(ten('2026-12-25'), T).why, null)
assert.equal(rhythm(ten('2026-12-20'), T).why, 'due')
assert.equal(rhythm(ten('2026-12-15'), T).why, 'quiet')
assert.equal(rhythm(ten('2026-12-15'), T).usual, 10)
assert.equal(rhythm(['2026-05-01', '2026-06-01', '2026-07-01', '2027-01-15'], T).why, null, 'a coming sailing is not quiet')
assert.equal(rhythm(['2026-12-01'], T).why, null); assert.equal(rhythm(['2026-11-01'], T).why, 'once'); assert.equal(rhythm([], T), null)
assert.equal(nameKey('M/s. Nitco Ltd.'), nameKey('NITCO LIMITED')); assert.notEqual(nameKey('Classic Marble Company'), nameKey('Classic Razors')); assert.equal(nameKey('Ltd'), 'LTD')
assert.equal(nameKey('A & B Pvt Ltd'), nameKey('A and B Private Limited')); assert.notEqual(nameKey('Texaco'), nameKey('Texa'))
const q = ten('2026-12-10'), w = (list, cust = []) => turns(list, cust, T).map((x) => [x.name, x.why])
assert.deepEqual(w([s('Small', q, 2), s('Big', q, 20), s('Old', ['2026-05-01']), s('Newer', ['2026-10-01']), s('Due', ten('2026-12-20'), 50), s('Fine', ten('2026-12-30'))]),
  [['Big', 'quiet'], ['Small', 'quiet'], ['Due', 'due'], ['Newer', 'once'], ['Old', 'once']])
assert.deepEqual(w([s('Big Ltd', q)], [c('BIG', { last_called: '2026-12-28' })]), [], 'spoken to this week')
assert.deepEqual(w([s('Big Ltd', q)], [c('BIG', { last_called: '2026-12-20' })]), [['Big Ltd', 'quiet']])
assert.deepEqual(w([s('Big Ltd', q)], [c('BIG', { next_call: '2027-01-08' })]), [], 'another day is planned')
assert.deepEqual(w([s('Big Ltd', q)], [c('BIG', { next_call: '2026-12-31' }), c('Other', { next_call: '2026-12-30' }), c('Later', { next_call: '2027-02-01' })]), [['Other', 'call'], ['BIG', 'call']], 'planned calls first, once each')
console.log('who to call: ok')
