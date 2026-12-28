// Fedrex: what a CFS bills beside its rates (Sandesh, 27 Dec 2026). The rates here are made up.   node tests/cfs/buy-rates.test.mjs
import assert from 'node:assert/strict'
import { buyTariffOn, checkBill, expectedLines, groundRent } from '../../src/lib/cfs/buyRates.ts'
const t = { id: 't', partner_code: 'MSWC', vendor_id: 'v', version: 1, start_date: '2026-12-01', status: 'active', free_days: 14, free_days_special: 5, special_multiplier: 2, slab_from: 'after_free', notes: null }
const c = (charge_code, rate20, rate40, unit = 'container') => ({ kind: 'charge', charge_code, label: charge_code, unit, day_from: null, day_to: null, rate20, rate40 })
const g = (day_from, day_to, rate20, rate40) => ({ kind: 'ground', charge_code: null, label: 'g', unit: 'day', day_from, day_to, rate20, rate40 })
const rates = [{ ...c('handling', 1000, 1500), label: 'Transport, weighment' }, c('exam_below25', 100, 200), c('scan', 50, 50), c('buy_destuffing', 10, 10, 'ton'), g(1, 3, 10, 20), g(4, 15, 30, 60), g(16, null, 100, 200)]
const box = (o = {}) => ({ id: 'b1', container_no: 'TEST1', size: '20GP', cargo: 'General', rms: false, below25: false, above25: false, scan_type: 'NA', weight: 20000, delivery_type: 'loaded', cfs_in_date: '2026-12-01', cfs_out_date: null, ...o })
const rent = (o, upto, tt = t) => { const r = groundRent(tt, rates, box(o), upto); return [r.days, r.total] }
// day 14 is the last free day; day 15 is day 1 of the slabs
assert.deepEqual([rent({}, '2026-12-14'), rent({}, '2026-12-15'), rent({}, '2026-12-18')], [[14, 0], [15, 10], [18, 60]])
assert.deepEqual(rent({ size: '40HC' }, '2026-12-18'), [18, 120])
assert.deepEqual(rent({ cfs_out_date: '2026-12-15' }, '2026-12-30'), [15, 10]) // stops on the day out
// the other way of counting: day 15 falls in the slab 4 to 15, day 16 in the last one
assert.deepEqual([rent({}, '2026-12-15', { ...t, slab_from: 'day_one' }), rent({}, '2026-12-16', { ...t, slab_from: 'day_one' })], [[15, 30], [16, 130]])
// special boxes: 5 free days and double; HAZ: 14 free days and double; tank: 14 and single
assert.deepEqual([rent({ size: '20RF', cargo: 'Reefer' }, '2026-12-06'), rent({ cargo: 'HAZ' }, '2026-12-15'), rent({ size: '20TK', cargo: 'Tank' }, '2026-12-15')], [[6, 20], [15, 20], [15, 10]])
assert.equal(groundRent(t, rates, box({ cfs_in_date: null }), '2026-12-20'), null)
// the version of the bill's day, only for that vendor; an older bill takes the first version
const two = [t, { ...t, id: 't2', version: 2, start_date: '2026-12-20' }]
assert.deepEqual([buyTariffOn(two, 'v', '2026-12-19')?.id, buyTariffOn(two, 'v', '2026-12-20')?.id, buyTariffOn(two, 'v', '2026-01-01')?.id, buyTariffOn(two, 'x', '2026-12-20')], ['t', 't2', 't', null])
const L = (charge_code, qty, rate, container_id = null) => ({ charge_code, description: charge_code ?? 'x', container_id, qty, rate })
const chk = (ls, boxes, d = '2026-12-10') => checkBill(t, rates, ls, boxes, d).map((r) => [r.tariff, r.over])
const both = [box(), box({ id: 'b2', container_no: 'TEST2', size: '40HC' })]
assert.deepEqual(chk([L('handling', 1, 1000, 'b1')], both), [[1000, 0]])
assert.deepEqual(chk([L('handling', 1, 1500, 'b1')], both), [[1000, 500]]) // the 40 ft rate on a 20 ft box
assert.deepEqual(chk([L('handling', 1, 1000), L('handling', 1, 1500)], both), [[2500, 0]])
assert.deepEqual([chk([L('handling', 1, 2500)], both), chk([L('handling', 1, 2600)], both)], [[[2500, 0]], [[2500, 100]]]) // one sum for both boxes
assert.deepEqual(chk([L('scan', 3, 50)], both), [[100, 50]]) // three scans, two boxes
assert.deepEqual(chk([L('weighment', 1, 300)], both), [[0, 300]])
assert.deepEqual(chk([L('exam_below25', 1, 100, 'b1')], [box({ rms: true })]), [[0, 100]])
assert.deepEqual(chk([L('handling', 1, 9000, 'b1')], [box({ cargo: 'HAZ' })]), [[null, 0]])
assert.deepEqual([chk([L('buy_destuffing', 20, 10)], [box()]), chk([L('buy_destuffing', 1, 200)], [box()]), chk([L('buy_destuffing', 1, 250)], [box()]), chk([L('buy_destuffing', 1, 200)], [box({ weight: null })])], [[[200, 0]], [[200, 0]], [[200, 50]], [[null, 0]]])
assert.deepEqual([chk([L('storage_per_day', 1, 60)], [box()], '2026-12-18'), chk([L('storage_per_day', 4, 30)], [box()], '2026-12-18'), chk([L('storage_per_day', 1, 60)], null)], [[[60, 0]], [[60, 60]], [[null, 0]]])
assert.deepEqual([chk([L(null, 1, 60)], both), chk([L('buy_ceiling', 1, 60)], both), chk([L('scan', 1, 0)], both)], [[[null, 0]], [[null, 0]], []])
// the charges by the rates pass their own check, whatever the box
for (const boxes of [both, [box({ below25: true, scan_type: 'D', delivery_type: 'destuff' })], [box({ rms: true, below25: true })], [box({ cargo: 'HAZ' })]]) {
  const { lines } = expectedLines(t, rates, boxes, { delivery_type: null }, '2026-12-31')
  assert.ok(lines.length && checkBill(t, rates, lines.map((l) => ({ ...l, description: l.label })), boxes, '2026-12-31').every((r) => r.tariff !== null && r.over === 0 && Math.abs(r.billed - r.tariff) < 0.01))
}
assert.match(expectedLines(t, rates, [box({ cargo: 'HAZ' })], { delivery_type: null }, '2026-12-05').notes[0], /printed tariff/)
// DRT, 28 Dec 2026: handling by kind of job order, rail freight by weight; no ground rent, weighment is not inside; made-up rates
const { blankRates, rateName, sizeOf } = await import('../../src/lib/cfs/buyRates.ts')
const rail = (ton_from, ton_to, rate20, rate40 = null) => ({ ...c('buy_rail_in', rate20, rate40), ton_from, ton_to })
const drt = [{ ...c('handling', 10, 20), jo_type: 'DPD' }, { ...c('handling', 13, 23), jo_type: 'Non-DPD' }, rail(null, 10, 100), rail(10, 20, 200), rail(20, null, 300), rail(null, 20, null, 400), rail(20, null, null, 500), c('buy_port_tpt', null, null), c('buy_scan_rail_d1', 7, 8)]
const dk = (ls, boxes) => checkBill(t, drt, ls, boxes, '2026-12-10').map((r) => [r.tariff, r.over, r.note]); const n2 = (x) => x.map((r) => r.slice(0, 2))
const dp = box({ jo_type: 'DPD' }), nd = box({ jo_type: 'Non-DPD' })
assert.deepEqual([n2(dk([L('handling', 1, 13, 'b1')], [dp])), n2(dk([L('handling', 1, 13, 'b1')], [nd])), n2(dk([L('handling', 1, 13)], null))], [[[10, 3]], [[13, 0]], [[13, 0]]])
assert.match(dk([L('handling', 1, 13)], [box({ jo_type: 'Enbloc' })])[0][2], /none for an En-Block/)
// the edge of a slab belongs to the lower one: 10 t is up to 10, 10.001 t is above
const rw = (weight, rate, size = '20GP') => dk([L('buy_rail_in', 1, rate, 'b1')], [box({ weight, size, jo_type: 'DPD' })])[0]
assert.deepEqual(n2([rw(10000, 100), rw(10001, 200), rw(20000, 300), rw(20001, 300), rw(20000, 400, '40HC'), rw(21000, 500, '40HC')]), [[100, 0], [200, 0], [200, 100], [300, 0], [400, 0], [500, 0]])
assert.match(rw(20000, 300)[2], /20 t of cargo/); assert.deepEqual(rw(null, 100), [null, 0, 'No weight on the box, so its weight slab is not known.'])
const mix = [box({ weight: 9000, jo_type: 'DPD' }), box({ id: 'b2', size: '40HC', weight: 25000, jo_type: 'DPD' })]
assert.deepEqual([n2(dk([L('buy_rail_in', 1, 600)], mix)), n2(dk([L('buy_rail_in', 1, 100, 'b1'), L('buy_rail_in', 1, 500, 'b2')], mix)), n2(dk([L('buy_rail_in', 1, 650)], mix))], [[[600, 0]], [[600, 0]], [[600, 50]]])
assert.deepEqual([L('weighment', 1, 5), L('storage_per_day', 1, 5), L('buy_port_tpt', 1, 5)].map((l) => dk([l], [dp])[0][0]), [null, null, null])
const ex = expectedLines(t, drt, [nd, box({ id: 'b3', jo_type: 'Enbloc', scan_type: 'D' })], { delivery_type: null }, '2026-12-31')
assert.deepEqual(ex.lines.map((l) => [l.charge_code, l.rate]), [['handling', 13]]); assert.equal(ex.notes.length, 4)
const bl = blankRates('DRT'); assert.equal(new Set(bl.map(rateName)).size, bl.length); assert.equal(bl.length, 23); assert.ok(rateName(bl[5]).endsWith('20 ft, above 10 to 20 t')); assert.deepEqual([sizeOf(drt[2]), sizeOf(drt[5]), sizeOf(drt[7]), sizeOf(bl[4]), sizeOf(bl[10])], ['20', '40', null, '20', '40']); assert.ok(blankRates().some((r) => r.kind === 'ground'))
console.log('cfs buying rates: ok')
