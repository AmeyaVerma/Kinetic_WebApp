// Fedrex: which tariff an invoice reads. A version whose saving stopped half way is never used (health check, 26 Dec 2026).   node tests/cfs/tariff.test.mjs
import assert from 'node:assert/strict'
import { containerServices, groupServices, storageParts } from '../../src/lib/cfs/charges.ts'
import { NOT_SAVED, customerTariff, jobTariff, storageFor } from '../../src/lib/cfs/tariff.ts'
const t = (id, version, start_date, status, source = null) => ({ id, customer_id: 'c', customer_name: 'C', partner_code: 'MSWC', version, start_date, status, storage_rate: null, free_days: null, source })
const all = [t('v1', 1, '2026-01-01', 'old'), t('v2', 2, '2026-12-01', 'active'), t('v3', 3, '2026-12-27', 'old', NOT_SAVED)]
const on = (d, list = all) => customerTariff(list, 'c', 'MSWC', d)?.id ?? null
assert.deepEqual([on('2026-06-01'), on('2026-12-26'), on('2026-12-27'), on('2025-01-01')], ['v1', 'v2', 'v2', 'v2'])
assert.equal(on('2026-12-28', [t('x', 1, '2026-12-27', 'old', NOT_SAVED)]), null)
// the customer on the job order decides, never the billing party (Sandesh, 27 Dec): the billing party 'b' has a tariff, the customer 'k' none, so no rate comes
const two = [...all, { ...t('b1', 1, '2026-01-01', 'active'), customer_id: 'b', customer_name: 'B' }, { ...t('n1', 1, '2026-01-01', 'old'), customer_id: null, customer_name: 'N Ltd' }]
const jo = (customer_id, customer_name, tariff_id = null) => jobTariff(two, { customer_id, customer_name, tariff_id }, 'MSWC', '2026-12-26')?.id ?? null
assert.deepEqual([jo('c', 'C'), jo('k', 'K'), jo('k', 'K', 'b1'), jo('c', 'C', 'b1'), jo(null, 'n ltd', 'n1'), jo(null, null, 'b1'), jobTariff(two, null, 'MSWC', '2026-12-26')], ['v2', null, null, 'v2', 'n1', null, null])
// a customer without a tariff is no dead end: the services come without a rate, never as zero
const box = { id: 'x', container_no: 'TEST1234567', size: '20GP', cargo: 'General', delivery_type: null, rms: false, below25: false, above25: false, scan_type: 'NA', cfs_in_date: null, cfs_out_date: null, free_days: 0 }
const got = containerServices(box, { tariff_id: null, jo_type: 'DPD', delivery_type: 'loaded' }, { lines: [], addons: [], defs: [], storageRate: null, today: '2026-12-26' })
assert.ok(got.rows.length === 1 && got.rows.every((r) => r.rate === null)); assert.match(got.notes.join(' '), /no tariff/)
// 27 Dec 2026, Sandesh's answers (rates here are made up)
const { chargeCells, chargeRows, slabProblem } = await import('../../src/lib/cfs/tariffForm.ts')
// lifecycle.ts takes only addDays from core.ts, which needs a browser: that one is given here
const { registerHooks } = await import('node:module')
registerHooks({ resolve: (n, c, next) => (n === './core' ? { url: 'data:text/javascript,' + encodeURIComponent('export const addDays = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10); export const istDay = (x) => (x.length > 10 ? new Date(Date.parse(x) + 198e5).toISOString().slice(0, 10) : x)'), format: 'module', shortCircuit: true } : next(/^\.\/\w+$/.test(n) ? `${n}.ts` : n, c)) })
const { STEPS, lifecycle, summary } = await import('../../src/lib/cfs/lifecycle.ts')
// storage by day slab: after the free days, or from the day of CFS IN with the free days free; only the days after those already billed
const slabs = [{ tariff_id: 'T', day_from: 8, day_to: null, rate20: 30, rate40: 60 }, { tariff_id: 'T', day_from: 1, day_to: 7, rate20: 10, rate40: 20 }]
const parts = (o) => storageParts({ slabs, from: 'after_free', free: 5, total: 14, size: '20GP', flat: null, ...o }).map((p) => [p.days, p.rate, p.text])
assert.deepEqual(parts({}), [[7, 10, 'DAY 1 TO 7 AFTER FREE DAYS'], [2, 30, 'DAY 8 ONWARDS AFTER FREE DAYS']])
assert.deepEqual(parts({ from: 'day_one', size: '40HC' }), [[2, 20, 'DAY 1 TO 7'], [7, 60, 'DAY 8 ONWARDS']])
assert.deepEqual([parts({ total: 5 }), parts({ done: 13 }), parts({ done: 14 }), parts({ slabs: [], flat: 9 })], [[], [[1, 30, 'DAY 8 ONWARDS AFTER FREE DAYS']], [], [[9, 9, '']]])
// a mixed job order: a line per size, the tariff's own rate first, then the standard rate; nothing is mandatory, a flagged charge comes by itself
const b2 = (id, size, o = {}) => ({ ...box, id, size, container_no: id, cfs_in_date: '2026-12-01', free_days: null, scan_type: 'D', ...o })
const ctx = { lines: ['20', '40'].map((size) => ({ tariff_id: 'T', cargo_type: 'General', delivery: 'Factory destuff', jo_type: 'DPD', size, item_name: 'H', rate: +size * 10, free_days: null })), addons: [{ tariff_id: 'T', code: 'scan', label: 'Scan', size: '20', rate: 111, multiplier: null }],
  defs: [{ code: 'scan', name: 'SCAN', active: true, mandatory: false, default_rate: 500, default_rate40: 600 }, { code: 'weighment', name: 'WEIGH', active: true, mandatory: false, default_rate: 50 }, { code: 'docs', name: 'DOCS', active: true, mandatory: true, default_rate: 70 }], storageRate: null, slabs, storageFrom: 'after_free', freeDays: 5, today: '2026-12-14' }
const jo2 = { tariff_id: 'T', jo_type: 'DPD', delivery_type: 'loaded' }; const run = (boxes, c = ctx) => groupServices(boxes.flatMap((b) => containerServices(b, jo2, c).rows)).map((l) => `${l.description} ${l.qty} x ${l.rate}`)
assert.deepEqual(run([b2('A', '20GP'), b2('B', '40HC'), b2('C', '40HC')]), ["IMPORT HANDLING & TRANSPORTATION (20') 1 x 200", "IMPORT HANDLING & TRANSPORTATION (40') 2 x 400", "SCAN (20') 1 x 111", "SCAN (40') 2 x 600", "STORAGE CHARGES, DAY 1 TO 7 AFTER FREE DAYS (20') 7 x 10", "STORAGE CHARGES, DAY 8 ONWARDS AFTER FREE DAYS (20') 2 x 30", "STORAGE CHARGES, DAY 1 TO 7 AFTER FREE DAYS (40') 14 x 20", "STORAGE CHARGES, DAY 8 ONWARDS AFTER FREE DAYS (40') 4 x 60", "DOCS (20') 1 x 70", "DOCS (40') 2 x 70"])
// the second invoice of a box: the extra days and what was done since, nothing twice
const was = (o) => ({ ...ctx, billed: new Map([['A', { storage_to: '2026-12-12', scanned: true, below25: false, above25: false, ...o }]]) })
assert.deepEqual([run([b2('A', '20GP')], was({})), run([b2('A', '20GP', { below25: true })], was({ scanned: false, storage_to: '2026-12-14' })), run([b2('A', '20GP', { below25: true })], was({ below25: true, storage_to: '2026-12-14' }))],
  [['STORAGE CHARGES, DAY 8 ONWARDS AFTER FREE DAYS 2 x 30'], ['CONTAINER EXAMINE CHARGES (UP TO 25%) 1 x null', 'SCAN 1 x 111'], []])
// the tariff form: one row for both sizes until the rates differ; the 45 ft percentage and a row per size stay as they are
const ad = (code, size, rate) => ({ code, label: code, size, unit: 'u', rate, multiplier: null }); const rows = [ad('w', null, 5), ad('s', '20', 1), ad('s', '40', 2), ad('size45_pct', '45', 10)]
assert.deepEqual(chargeRows(chargeCells(rows)), rows); assert.deepEqual(chargeRows(chargeCells([rows[0]]).map((c) => ({ ...c, r40: '7' }))), [ad('w', '20', 5), ad('w', '40', 7)])
assert.ok(slabProblem([{ day_from: 1, day_to: null, rate20: 1, rate40: 1 }, { day_from: 1, day_to: null, rate20: 1, rate40: 1 }])); assert.equal(slabProblem([{ day_from: 1, day_to: 3, rate20: 1, rate40: 1 }, { day_from: 4, day_to: null, rate20: 1, rate40: null }]), null)
// his order of the flow; the saved keys stay; the optional billing step never blocks
assert.equal(STEPS.slice(11).map((s) => s.n).join(' '), '12 14 15 16 13 17 20 18 19'); assert.ok(STEPS.every((s, i) => s.no === i + 1))
const lc = lifecycle({ jo: { created_at: '2026-12-01', status: 'ready', jo_type: 'DPD', mailed_at: null, eta: null, invoiced: false, closed: false, closed_at: null }, cs: [], files: [], invoices: [], bills: [], nocs: [], other: [] }, [], '2026-12-27')
// other billing: ticks by itself when there is an entry; anyone but an Admin has no such step, and the numbers close up
const lcS = lifecycle({ jo: { created_at: '2026-12-01', status: 'ready', jo_type: 'DPD', mailed_at: null, eta: null, invoiced: false, closed: false, closed_at: null }, cs: [], files: [], invoices: [], bills: [], nocs: [] }, [], '2026-12-27')
const lcO = lifecycle({ jo: { created_at: '2026-12-01', status: 'ready', jo_type: 'DPD', mailed_at: null, eta: null, invoiced: false, closed: false, closed_at: null }, cs: [], files: [], invoices: [], bills: [], nocs: [], other: ['2026-12-20', '2026-12-22'] }, [], '2026-12-27')
assert.ok(!lcS.some((s) => /other/i.test(s.name)) && lcS.every((s, i) => s.no === i + 1) && lcS.length === 19); assert.deepEqual(((s) => [s.done, s.doneOn, s.skip])(lcO.find((s) => s.n === 20)), [true, '2026-12-22', false])
assert.ok(lc.find((s) => s.n === 20).skip && !lc.find((s) => s.n === 20).late && summary(lc).total === 19)
// 28 Dec 2026, Siddharth: a storage table for a kind of job order, used only when the customer has no storage rate; made-up rates
const S = { ...t('S', 1, '2026-12-28', 'active'), customer_id: null, customer_name: 'Every customer, DPD', standard_for: 'DPD', free_days: 6, storage_from: 'day_one' }; const own = { ...t('T', 1, '2026-12-01', 'active'), free_days: 9 }
const from = (o, kind, x = {}) => { const r = storageFor(o, kind, 'MSWC', '2026-12-29', { tariffs: [own, S], slabs: [{ tariff_id: 'S' }], addons: [], lines: [{ tariff_id: 'T', jo_type: 'DPD' }], ...x }); return [r.tariff?.id ?? null, r.free] }
assert.deepEqual([from(own, 'DPD'), from({ ...own, free_days: 3 }, 'DPD'), from(own, 'DPD', { lines: [{ tariff_id: 'T', jo_type: 'Non-DPD' }] }), from(null, 'DPD'), from(own, 'Enbloc'), from(null, 'Enbloc')], [['S', 9], ['S', 6], ['S', 6], ['S', 6], ['T', 0], [null, 0]])
assert.deepEqual([from(own, 'DPD', { slabs: [{ tariff_id: 'S' }, { tariff_id: 'T' }] }), from({ ...own, storage_rate: 0 }, 'DPD'), from(own, 'DPD', { addons: [{ tariff_id: 'T', code: 'storage_per_day', rate: 5 }] }), from(own, 'DPD', { addons: [{ tariff_id: 'T', code: 'storage_per_day', rate: null }] })].map((x) => x[0]), ['T', 'T', 'T', 'S'])
assert.equal(jobTariff([S], { customer_id: null, customer_name: S.customer_name, tariff_id: 'S' }, 'MSWC', '2026-12-29'), null) // never a customer's tariff
// days at rate 0 are no line; the multiple is on the 20 ft rate for a 40 ft box too, and never below its ordinary rate
const sS = [{ tariff_id: 'S', day_from: 1, day_to: 6, rate20: 0, rate40: 0 }, { tariff_id: 'S', day_from: 7, day_to: null, rate20: 10, rate40: 20 }]
const sx = (boxes, addons = [{ tariff_id: 'S', code: 'storage_mult_3x', label: '', size: null, rate: null, multiplier: 3 }]) => { const r = boxes.map((b) => containerServices(b, { ...jo2, tariff_id: null }, { ...ctx, addons, slabs: sS, storageFrom: 'day_one', freeDays: 0, storageTid: 'S', storageName: 'Every customer, DPD', today: '2026-12-08' })); return [r.flatMap((x) => x.rows).filter((x) => x.code === 'storage_per_day').map((x) => [x.qty, x.rate]), r.flatMap((x) => x.notes).join(' ')] }
assert.deepEqual(sx([b2('A', '20GP'), b2('B', '40HC'), b2('C', '20GP', { cargo: 'ODC' }), b2('D', '40HC', { cargo: 'ODC' }), b2('E', '40FR'), b2('F', '20OT')])[0], [[2, 10], [2, 20], [2, 30], [2, 30], [2, 30], [2, 30]])
const hz = sx([b2('A', '40HC', { cargo: 'HAZ' })]); assert.deepEqual(hz[0], [[2, 20]]); assert.match(hz[1], /no storage multiple.*Check it/); assert.match(hz[1], /Every customer, DPD/)
assert.deepEqual(sx([b2('A', '20RF'), b2('B', '40HC', { cargo: 'Reefer' }), b2('C', '20TK')], [{ tariff_id: 'S', code: 'storage_mult_2x', label: '', size: null, rate: null, multiplier: 2 }])[0], [[2, 20], [2, 20], [2, 20]])
// 28 Dec 2026, full test. Free days are those of the handling line a box is charged by, else the tariff's (the database: _cfs_free_days)
const lin = { ...t('L', 1, '2026-01-01', 'active'), storage_rate: 10, free_days: 10 }
const fl = [['Dock destuff', 'DPD', '20', 7], ['Dock destuff', 'Any', '40', 5], ['Factory destuff', 'DPD', '20', null]].map(([delivery, jo_type, size, free_days]) => ({ tariff_id: 'L', cargo_type: 'General', delivery, jo_type, size, free_days }))
const freeOf = (size, delivery, type = 'DPD') => storageFor(lin, type, 'MSWC', '2026-12-28', { tariffs: [lin], slabs: [], addons: [], lines: fl }, { size, delivery }).free
assert.deepEqual([freeOf('20GP', 'destuff'), freeOf('40HC', 'destuff'), freeOf('20GP', 'loaded'), freeOf('20GP', null), freeOf('20GP', 'destuff', 'Enbloc')], [7, 5, 10, 10, 0]) // 31 Dec: En-Block has no free days, also with a storage rate of its own
assert.equal(storageFor(lin, 'DPD', 'MSWC', '2026-12-28', { tariffs: [lin], slabs: [], addons: [], lines: fl }).free, 10)
// a reefer box on the General handling rate is said, a General one is not
const say = (cargo) => containerServices(b2('A', '20GP', { cargo }), jo2, ctx).notes.join(' ')
assert.match(say('Reefer'), /A is Reefer: the tariff has no handling rate for Reefer, so the General rate is used/); assert.doesNotMatch(say('General'), /no handling rate for/)
// a vendor's bill number written another way is the same number
const { noKey } = await import('../../src/lib/cfs/numbers.ts')
assert.equal(new Set(['INV/001', 'inv-1', 'INV001', ' Inv 0001 '].map(noKey)).size, 1); assert.notEqual(noKey('1/11'), noKey('11/1')); assert.notEqual(noKey('A-10'), noKey('A-1'))
// 30 Dec 2026, Siddharth: a charge per TEU is charged twice on a 40 ft; a rate typed for the 40 ft is the price of that box; per container stays one
const { tariffCharges } = await import('../../src/lib/cfs/tariff.ts')
const teuAd = (unit, extra = []) => [{ tariff_id: 'T', code: 'fuel_congestion', label: 'F', size: null, unit, rate: 10, multiplier: null }, ...extra]
const fuel = (boxes, addons) => run(boxes, { ...ctx, addons, today: '2026-12-01' }).filter((l) => /FUEL/.test(l)).map((l) => l.replace(/^FUEL & CONGESTION SURCHARGE CHARGES ?/, ''))
const at40 = [{ tariff_id: 'T', code: 'fuel_congestion', label: 'F', size: '40', unit: 'per TEU', rate: 15, multiplier: null }]
assert.deepEqual([fuel([b2('A', '20GP')], teuAd('per TEU')), fuel([b2('A', '40HC')], teuAd('per TEU')), fuel([b2('A', '45HC')], teuAd('per TEU')), fuel([b2('A', '20GP'), b2('B', '40HC'), b2('C', '40GP')], teuAd('per TEU')), fuel([b2('A', '40HC')], teuAd('per container')), fuel([b2('A', '40HC')], teuAd(null)), fuel([b2('A', '40HC')], teuAd('per TEU', at40))],
  [['1 x 10'], ['2 x 10'], ['2 x 10'], ["(20') 1 x 10", "(40') 4 x 10"], ['1 x 10'], ['1 x 10'], ['1 x 15']])
const picks = (boxes, addons) => tariffCharges('T', { lines: [], addons, boxes, names: (c) => c }).filter((c) => c.code !== 'handling').map((c) => [c.qty, c.rate])
assert.deepEqual([picks([{ size: '40HC' }], teuAd('per TEU')), picks([{ size: '20GP' }, { size: '40HC' }], teuAd('per TEU')), picks([{ size: '40HC' }], teuAd('per container')), picks([{ size: '40HC' }], teuAd('per TEU', at40))], [[[2, 10]], [[1, 10], [2, 10]], [[1, 10]], [[1, 15]]])
// outside Maharashtra is only IGST: by the GSTIN, without one by the state
const { gstModeFor, gstPlace, supplyPlace } = await import('../../src/lib/cfs/gst.ts')
assert.deepEqual([['27AAA', 'Gujarat'], ['24AAA', 'Maharashtra'], [null, 'Gujarat'], ['', ' maharashtra '], [null, 'Maharashtra (27)'], [null, 'MH'], [null, null], ['URP', 'Goa']].map(([g, s]) => gstModeFor(g, s)), ['intra', 'inter', 'inter', 'intra', 'intra', 'intra', 'intra', 'inter'])
assert.equal(gstPlace(null, ' '), 'unknown')
assert.deepEqual([['24AAA', null], ['24AAA', 'Gujarat'], [null, 'Rajasthan'], [null, null], ['27AAA', 'Maharashtra (27)'], [null, 'Somewhere']].map(([g, s]) => supplyPlace(g, s)), ['Gujarat (24)', 'Gujarat (24)', 'Rajasthan (08)', 'Maharashtra (27)', 'Maharashtra (27)', 'Somewhere'])
console.log('cfs tariff: ok')
