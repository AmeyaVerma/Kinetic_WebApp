import assert from 'node:assert/strict'
import { bars, runningNow } from '../../src/lib/everything.ts'
import { lateBoxes } from '../../src/lib/klFigures.ts'

const ship = (id, o = {}) => ({ id, ref: `S-${id}`, nv: true, etd: null, ...o })
const stages = [{ id: 'a', no: 7, stage: 'Empty back', held: false }, { id: 'b', no: 3, stage: 'Sailed', held: false }, { id: 'c', no: 0, stage: 'Booked', held: true }, { id: 'd', no: 5, stage: 'Arrived', held: false }]
const r = { ships: [ship('a', { etd: '2026-12-20' }), ship('b', { etd: '2026-12-01' }), ship('c'), ship('d', { etd: '2026-12-10' }), ship('x'), ship('f', { nv: false })],
  data: { invoices: [{ ff: 'b', net: 100, inr: 118 }, { ff: 'b', net: null, inr: 50 }, { ff: 'x', net: 9, inr: 9 }, { ff: null, net: 5, inr: 5 }],
    profit: [{ ff: 'b', profit: 40, missing: [] }, { ff: 'd', profit: 900, missing: ['Slot cost'] }] } }
const run = runningNow(r, stages)
assert.deepEqual(run.map((x) => x.id), ['d', 'b', 'c', 'a'], 'on the way first, then only booked, then empties back; a closed booking and freight stay out')
assert.deepEqual(run.map((x) => x.sell), [null, 150, null, null], 'nothing billed is not 0')
assert.deepEqual(run.map((x) => x.margin), [null, 40, null, null], 'a missing cost is never shown as a margin')
assert.equal(runningNow({ ...r, data: { ...r.data, profit: null } }, stages)[1].margin, null, 'no profit list yet: costs not in')

const rows = [...'AAABBCDEF'].map((k) => ({ key: k, label: `Port ${k}` })).concat([{ key: null, label: 'Port not known' }])
const b = bars(rows, (k) => `/fleet?port=${k}`, '/fleet', 4)
assert.deepEqual(b.map((x) => x.n), [3, 2, 1, 4]); assert.equal(b.reduce((s, x) => s + x.n, 0), rows.length, 'the bars add up to every container')
assert.ok(b[0].to === '/fleet?port=A' && b[3].to === '/fleet' && bars(rows.slice(-1), (k) => k, '/fleet')[0].to === '/fleet')

const late = lateBoxes([{ no: 'SAMU1', back: false, left: -3 }, { no: 'SAMU1', back: false, left: -5 }, { no: 'SAMU2', back: true, left: -9 }, { no: 'SAMU3', back: false, left: 0 }, { no: null, back: false, left: -1 }, { no: 'SAMU4', back: false, left: null }])
assert.deepEqual([...late], [['SAMU1', 5]], 'late = past the last free day by the container clock, not back, each container once')
console.log('Everything: running shipments, bars and late containers passed')
