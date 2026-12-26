import assert from 'node:assert/strict'
import { ageText, countsOf, groupRows, linesOf, shortRefs, todoKind, weeksOpen } from '../../src/lib/weeklyCheck'

const row = (o) => ({ id: Math.random().toString(), state: 'open', rule: 'rates', grp: 'missing', dept: 'Rates', who: 'x', title: 'Rates', fix: 'Enter', sort: 30, item_key: '', mark: '', ref: 'RKSF2627000001', what: 'Sell and buy are not entered', link: null, first_seen: '2027-01-08', ...o })
const rep = { for_day: '2027-01-08', is_first: false }

// weeks: the same Friday is new, a week later is 1 week
assert.equal(weeksOpen('2027-01-08', '2027-01-08'), 0)
assert.equal(weeksOpen('2026-12-25', '2027-01-08'), 2)
assert.equal(ageText({ first_seen: '2027-01-08' }, rep), 'New')
assert.equal(ageText({ first_seen: '2027-01-01' }, rep), '1 week')
assert.equal(ageText({ first_seen: '2026-12-18' }, rep), '3 weeks')
assert.equal(ageText({ first_seen: '2027-01-08' }, { ...rep, is_first: true }), '', 'the first report calls nothing new')

// numbers: only the end is repeated, and never across two different series
assert.equal(shortRefs(['RKSF2627000008', 'RKSF2627000009', 'RKSF2627000010']), 'RKSF2627000008, 009, 010')
assert.equal(shortRefs(['RKSF2627000008', 'RKS2627009', 'RKS2627010']), 'RKSF2627000008, RKS2627009, 010')
assert.equal(shortRefs(['Sample Tiles', 'Sample Stones']), 'Sample Tiles, Sample Stones')

// groups follow the report's order; the same words share a line unless the ages differ
const rows = [row({ ref: 'RKSF2627000002' }), row({}), row({ ref: 'RKSF2627000003', first_seen: '2027-01-01' }), row({ rule: 'a', title: 'A', sort: 10, grp: 'correct', what: 'one' }), row({ state: 'fixed' }), row({ state: 'fine' })]
const open = rows.filter((r) => r.state === 'open')
const g = groupRows(open)
assert.deepEqual(g.map((x) => x.rule), ['a', 'rates'])
assert.deepEqual(linesOf(g[1], rep), [{ refs: 'RKSF2627000001, 002', what: 'Sell and buy are not entered', age: 'New' }, { refs: 'RKSF2627000003', what: 'Sell and buy are not entered', age: '1 week' }])

// the figures leave out what was marked fine
assert.deepEqual(countsOf(rows, rep), { correct: 1, missing: 3, fresh: 3, fixed: 1 })
assert.equal(countsOf(rows, { ...rep, is_first: true }).fresh, null)
// a to-do of the ERP opens only in its own company: Kinetic's title says so
assert.equal(todoKind('Weekly check, 25 Dec: 3 to correct, 2 major things missing'), 'rks')
assert.equal(todoKind('Kinetic weekly check, 25 Dec: 3 to correct'), 'kinetic')
console.log('weekly check: all passed')
