// kr/168: the rules of Lines, Lanes, Map, Turnaround and Free days in the Company report
import test from 'node:test'
import assert from 'node:assert/strict'
import { arrival, averages, bandOf, closingTurns, exposure, freeRows, freeState, invoiceTurns, lanesOf, leftWord, linesOf, sideWord, spot, turnsBy } from '../../src/lib/reportFigures.ts'
import { bend, sketchOf, whereIs } from '../../src/lib/tradeMap.ts'
const bk = (id, teu, o = {}) => ({ id, ref: id, nv: false, type: 'Import', customer: 'C', cid: 'c', pol: 'Mersin', pod: 'Nhava Sheva', fpod: '', line: 'MSC', agent: '', aid: null, n: teu, teu, booked: '2026-12-05', closed: null, missing: [], ...o })
const rp = (id, o = {}) => ({ id, imp: true, etd: '2026-11-01', eta: '2026-12-01', ata: null, rolls: 0, late: null, inv: null, closed: null, free: null, ...o })
const rt = (id, sell, buy, n, o = {}) => ({ id, nv: false, ref: id, box: '20GP', n, teu: 1, cur: 'USD', sell, inc: null, buy, buy_cur: 'USD', rebate: null, ...o })
const T = '2027-01-02', YR = { from: '2026-04-01', to: T }

test('arrival: the day entered, else the ETA once it has passed', () => {
  assert.deepEqual(arrival(rp('1', { ata: '2026-12-03' }), T), { d: '2026-12-03', eta: false }); assert.deepEqual(arrival(rp('1'), T), { d: '2026-12-01', eta: true })
  assert.equal(arrival(rp('1', { eta: '2027-01-20' }), T), null); assert.equal(arrival(rp('1', { eta: null }), T), null)
})
test('averages are weighted by TEUs, leave incentive out of the margin, and agree with each other', () => {
  const a = averages([rt('1', 1000, 800, 3, { inc: 100 }), rt('2', 1400, 1000, 1), rt('3', 9999, null, 50)], 80)
  assert.deepEqual([a.sell, a.buy, a.margin, a.rated], [1100, 850, 175, 4]); assert.equal(averages([rt('3', 900, null, 5)], 80).sell, 900); assert.equal(averages([], 80).margin, null)
})
test('lines: transit on arrived bookings, delay on delayed ones, one line however it is typed', () => {
  const [m, c] = linesOf([bk('1', 10), bk('2', 5, { line: 'msc' }), bk('3', 2, { line: 'CMA CGM' })], { today: T, rows: [rp('1', { ata: '2026-12-11' }), rp('2', { eta: '2026-12-01', late: 6, rolls: 1 }), rp('3', { eta: '2027-02-01' })] }, [rt('1', 1000, 800, 10)], 80)
  assert.deepEqual([m.n, m.teu, m.transit, m.arrived, m.byEta, m.rolls, m.delay, m.delayed, m.margin], [2, 15, 35, 2, 1, 1, 6, 1, 200]); assert.deepEqual([c.transit, c.delay, c.margin], [null, null, null])
})
test('lanes end at the final destination, and one port has one name', () => {
  const l = lanesOf([bk('1', 10, { pod: 'Jawaharlal Nehru (Nhava Sheva)', fpod: 'ICD TUMB' }), bk('2', 3), bk('3', 1, { pod: 'NHAVA SHEVA' }), bk('4', 9, { pol: '', pod: '' })], { today: T, rows: [] }, [], null)
  assert.deepEqual(l.map((x) => [x.name, x.teu]), [['Mersin → ICD Tumb', 10], ['Mersin → Nhava Sheva', 4], ['Ports not set', 9]])
  assert.equal(spot('MUNDRA PORT SEZ').key, spot('Mundra').key); assert.equal(spot(''), null); assert.deepEqual([150, 149, 49, null].map(bandOf), ['good', 'mid', 'low', 'none'])
})
test('turnaround: imports only, by the day it was closed or invoiced, before or after arrival', () => {
  const B = [bk('1', 1), bk('2', 1), bk('3', 1)], rep = { today: T, rows: [rp('1', { ata: '2026-12-01', closed: '2026-12-31', inv: '2026-11-26' }), rp('2', { ata: '2026-12-01', closed: '2026-12-11', inv: '2026-12-05' }), rp('3', { imp: false, ata: '2026-12-01', closed: '2026-12-11' })] }
  assert.deepEqual(closingTurns(B, rep, YR).map((t) => t.days), [30, 10]); assert.deepEqual(turnsBy(closingTurns(B, rep, YR)).map((t) => [t.n, t.avg]), [[2, 20]]); assert.deepEqual(invoiceTurns(B, rep, YR).map((t) => t.days), [4, -5])
  assert.equal(closingTurns(B, rep, { from: '2026-12-20', to: T }).length, 1); assert.deepEqual([-5, 0, 1].map(sideWord), ['5 days before', 'On the day', '1 day after'])
})
test('free days: one line per booking and last day, over first, no amount made up', () => {
  const b = (id, no, end, left, cost = null) => ({ id, nv: false, ref: id, customer: '', line: 'MSC', dir: 'Import', no, end, left, cost, cur: 'USD' }), all = [b('1', 'A', '2027-01-04', 2), b('1', 'B', '2027-01-04', 2), b('2', 'C', '2026-12-30', -3, 240), b('2', 'D', '2026-12-30', -3), b('3', 'E', null, null)]
  assert.deepEqual(freeRows(all, () => 5).map((r) => [r.ref, r.n, r.of, r.left, r.cost]), [['2', 2, 5, -3, 240], ['1', 2, 5, 2, null]]); assert.deepEqual(exposure(all), { sums: [['USD', 240]], unpriced: 1 })
  assert.deepEqual([-1, 0, 3, 4, null].map((left) => freeState({ left })), ['over', 'near', 'near', 'inside', 'unset']); assert.deepEqual([-1, 0, 2].map(leftWord), ['1 day over', 'Ends today', '2 days left'])
})
test('map: ports keep their order, names do not cover each other, an unknown port is named', () => {
  const ports = ['Mersin', 'Antalya', 'Iskenderun', 'Izmir', 'Aliaga', 'Gemlik', 'Samsun', 'Sines', 'Genoa', 'La Spezia', 'Houston', 'Jebel Ali'], to = ['Nhava Sheva', 'ICD TUMB', 'Hazira', 'Mundra']
  const l = lanesOf([...ports.map((p, i) => bk(p, 3 + i, { pol: p, fpod: to[i % 4] })), bk('x', 2, { pol: 'Nowhere Port' })], { today: T, rows: [] }, [], null), m = sketchOf(l)
  assert.equal(m.dots.length, 16); assert.equal(m.arcs.length, 12); assert.deepEqual(m.off, ['Nowhere Port']); assert.equal(whereIs('Nowhere Port'), null)
  const box = m.dots.map((d) => { const w = `${d.name} ${d.teu}`.length * 7, x = d.anchor === 'start' ? d.tx : d.anchor === 'end' ? d.tx - w : d.tx - w / 2; return [x, d.ty - 11, x + w, d.ty + 3] })
  for (let i = 0; i < box.length; i++) { assert.ok(box[i][0] >= 0 && box[i][2] <= m.w, m.dots[i].name); for (let j = i + 1; j < box.length; j++) assert.ok(box[i][2] <= box[j][0] || box[j][2] <= box[i][0] || box[i][3] <= box[j][1] || box[j][3] <= box[i][1], `${m.dots[i].name} / ${m.dots[j].name}`) }
  const f = bend([0, 1, 50], 0, 100, 5), v = [-10, 0, 0.5, 1, 20, 50, 60].map(f); assert.deepEqual([...v].sort((a, b) => a - b), v); assert.equal(sketchOf([]).dots.length, 0)
})
