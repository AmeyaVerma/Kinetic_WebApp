// kr/163: the rules of the Agents page
import test from 'node:test'
import assert from 'node:assert/strict'
import { agentRate, agentsIn, avgDays, dayWords, ongoing, slowest, wrongDates } from '../../src/lib/agentFigures.ts'
const R = { from: '2026-12-01', to: '2026-12-31' }
const bk = (id, aid, teu, o = {}) => ({ id, ref: id, nv: false, customer: 'C', cid: null, pol: 'Mersin', pod: 'Hazira', fpod: '', line: 'MSC', agent: aid && `Agent ${aid}`, aid, n: teu, teu, booked: '2026-12-05', closed: null, missing: [], ...o })
const rt = (id, aid, buy, o = {}) => ({ id, nv: false, ref: id, cid: null, customer: 'C', pol: 'Mersin', pod: 'Hazira', fpod: '', line: 'MSC', agent: `Agent ${aid}`, aid, etd: '2026-12-10', made: '2026-12-01', closed: null, box: '20GP', n: 1, teu: 1, cur: 'USD', sell: null, inc: null, buy, buy_cur: 'USD', rebate: null, ver: '', ...o })
const D = { today: '2027-01-02', usd: 80, bookings: [bk('1', 'a', 10), bk('2', 'a', 20, { closed: '2026-12-20', line: 'msc' }), bk('3', 'a', 5), bk('4', 'b', 50), bk('5', null, 9), bk('6', 'a', 99, { booked: '2026-11-01' })] }
const A = { usd: 80, rows: [{ id: '1', sent: '2026-12-01', conf: '2026-12-03', rebate: 100 }, { id: '2', sent: '2026-12-01', conf: '2026-12-05', rebate: null }, { id: '3', sent: '2026-12-08', conf: '2026-10-06', rebate: 50 }, { id: '4', sent: '2026-12-01', conf: null, rebate: null }, { id: '6', sent: '2026-10-01', conf: '2026-11-30', rebate: 999 }] }

test('bookings of the period, the average without wrong dates, buy weighted by TEUs, rebate credit', () => {
  const rows = agentsIn(D, A, [rt('1', 'a', 900, { n: 10 }), rt('2', 'a', 1200, { n: 10, box: '40HC', teu: 2 }), rt('6', 'a', 1, {})], R)
  assert.deepEqual(rows.map((r) => [r.name, r.n, r.teu, r.open, r.days, r.daysN, r.lines.length, r.buy, r.rebate]), [['Agent b', 1, 50, 1, null, 0, 1, null, 0], ['Agent a', 3, 35, 2, 3, 2, 1, 700, 150]])
  assert.equal(avgDays(rows), 3); assert.equal(slowest(rows).key, 'a'); assert.deepEqual(wrongDates(D, A, R).map((b) => b.id), ['3']); assert.equal(wrongDates(D, A, R, 'b').length, 0)
  assert.equal(dayWords(1), '1.0 day'); assert.equal(avgDays([]), null); assert.equal(slowest([]), null)
})
test('ongoing rates: the latest buy of an agent, POL and line, open bookings only', () => {
  const l = ongoing([rt('1', 'a', 900), rt('2', 'a', 950, { etd: '2026-12-20', line: 'Msc' }), rt('3', 'a', 800, { etd: '2026-12-25', closed: '2026-12-30' }), rt('4', 'a', 700, { line: 'CMA' }), rt('5', 'a', null, { etd: '2026-12-29' }), rt('6', 'b', 600)])
  assert.deepEqual(l.map((r) => r.id).sort(), ['2', '4', '6']); assert.equal(ongoing([rt('6', 'b', 600)], 'a').length, 0)
  assert.deepEqual(agentRate(rt('1', 'a', 1000, { teu: 2, rebate: 50 }), 80), { buy: 500, rebate: 25, pay: 525 }); assert.equal(agentRate(rt('1', 'a', null), 80).pay, null)
  assert.deepEqual(agentRate(rt('1', 'a', 80000, { nv: true, buy_cur: 'INR', cur: 'INR', rebate: 50 }), 80), { buy: 1000, rebate: 50, pay: 1050 })
})
