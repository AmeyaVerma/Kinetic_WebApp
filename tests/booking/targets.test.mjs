// kr/169: targets and concentration
import test from 'node:test'
import assert from 'node:assert/strict'
import { spanOf } from '../../src/lib/companyFigures.ts'
import { concentrationOf, customerTargets, ofTarget, partsBy, saysOf, scopeOf, targetFor } from '../../src/lib/targets.ts'
const T = '2027-01-20', fy = spanOf('fy', T), mo = spanOf('month', T), qu = spanOf('quarter', T)
const bk = (id, teu, o = {}) => ({ id, ref: id, nv: false, customer: 'Nitco Ltd', cid: 'n', pol: 'Mersin', pod: 'Nhava Sheva', fpod: '', line: 'MSC', agent: 'VGL', aid: 'v', n: teu, teu, booked: '2026-12-05', closed: null, missing: [], ...o })
const a = (key, scope, value) => ({ key, scope, value })

test('a month without its own target takes a twelfth of the year, a quarter adds its months', () => {
  const l = [a('target_teu', 'fy2026', 480), a('target_teu', '2027-01', 70)]
  assert.deepEqual([fy, mo, qu].map(scopeOf), ['fy2026', '2027-01', null])
  assert.deepEqual(targetFor(l, 'target_teu', fy), { v: 480, part: false }); assert.deepEqual(targetFor(l, 'target_teu', mo), { v: 70, part: false }); assert.deepEqual(targetFor(l, 'target_teu', qu), { v: 150, part: true })
  assert.deepEqual(targetFor(l, 'target_teu', spanOf('month', '2026-12-10')), { v: 40, part: true }); assert.deepEqual(targetFor([l[1]], 'target_teu', qu), { v: null, part: false }); assert.equal(targetFor(l, 'target_profit', fy).v, null)
  assert.equal(ofTarget(5, null), null); assert.equal(ofTarget(45, 60), 0.75)
})
test('customers: target kept by id or by the name typed before the customer was linked', () => {
  const rows = [bk('1', 10), bk('2', 30, { cid: null, customer: 'Royale Impex' }), bk('3', 5, { cid: 'o', customer: 'Old', booked: '2026-01-05' })]
  const r = customerTargets(rows, [a('target_customer_teu', 'fy2026|n', 40), a('target_customer_teu', 'fy2026|ROYALEIMPEX', 60)], fy)
  assert.deepEqual(r.map((x) => [x.name, x.teu, x.target, x.of]), [['Royale Impex', 30, 60, 0.5], ['Nitco Ltd', 10, 40, 0.25]]); assert.equal(customerTargets(rows, [], fy, true).length, 3)
  assert.equal(customerTargets([bk('1', 10)], [a('target_customer_teu', 'fy2026|NITCOLTD', 20)], fy)[0].target, 20)
})
test('five names and the rest; what has no name is counted apart', () => {
  const rows = ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((x, i) => bk(x, 10 - i, { customer: x, cid: x })), p = partsBy([...rows, bk('z', 3, { customer: '—', cid: null })], 'customer', 'teu')
  assert.deepEqual(p.rows.map((r) => [r.name, r.v]), [['A', 10], ['B', 9], ['C', 8], ['D', 7], ['E', 6], ['Others', 9]]); assert.equal(p.none, 3); assert.equal(p.total, 49); assert.equal(partsBy(rows.slice(0, 6), 'customer', 'teu').rows.length, 6)
})
test('said in words only when one name carries more than half', () => {
  const P = { sell: 0, inc: 0, buy: 0, freight: 8000, local: null, ls: null, lc: null, anc: 0 }, one = bk('1', 64, { p: P, fx: 80 }), rest = ['B', 'C', 'D', 'E'].map((x) => bk(x, 9, { customer: x, cid: x, agent: x, aid: x, line: x === 'B' ? 'MSC' : x }))
  assert.equal(saysOf(concentrationOf({ booked: [one, ...rest], counted: [one] })), 'All closed freight profit with rates, USD 100, comes from one customer, Nitco Ltd. 64% of TEUs are Nitco Ltd, 73% move on MSC and 64% go through the agent VGL.')
  assert.equal(saysOf(concentrationOf({ booked: rest.map((b) => ({ ...b, line: b.customer })), counted: [] })), null)
  assert.equal(saysOf(concentrationOf({ booked: rest.map((b) => ({ ...b, line: 'MSC' })), counted: [] })), '100% of TEUs move on MSC.')
  const kl = ['B', 'C', 'D'].map((x) => bk(x, 5, { customer: x, cid: x, agent: '', aid: null, line: null, nv: true })), c = concentrationOf({ booked: [...kl, bk('5', 4, { customer: 'E', cid: 'e' })], counted: [] })
  assert.equal(saysOf(c), '79% of TEUs move on Kinetic NVOCC.'); assert.equal(c.agent.rows[0].share, 1)
})
