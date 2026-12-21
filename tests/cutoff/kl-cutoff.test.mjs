// Kinetic NVOCC SI, VGM and gate cut-off alerts (21 Dec): the rules in src/pages/kinetic/klCutoffRules.ts.
import assert from 'node:assert/strict'
import { cutoffMoment, klCutoffAlerts, missingFor, whenText, alertLine } from '../../src/pages/kinetic/klCutoffRules.ts'

const NOW = Date.parse('2026-12-21T12:00:00+05:30') // Monday noon, India
const base = { id: 'b1', ref: 'KLNVO2627000070', party: 'Acme', vessel: 'MSC ANNA / 2651W', direction: 'Export', status: 'Booked', cancelled: false,
  si: null, vgm: null, gateClose: null, cyCutoff: null, boxNos: ['ABCU1234567', 'ABCU7654321'], boxQty: 2 }
const facts = (o = {}) => ({ ticks: new Set(), gatedIn: new Set(), vgmBoxes: new Set(), sailed: false, ...o })
const run = (b, f = facts()) => klCutoffAlerts([{ ...base, ...b }], new Map([['b1', f]]), NOW)
let n = 0
const t = (name, fn) => { fn(); n++; console.log('ok', name) }

t('date-only cut-off counts until 11:59 PM India time', () => {
  const m = cutoffMoment('2026-12-21T00:00:00+00:00')
  assert.equal(m.dateOnly, true)
  assert.equal(new Date(m.at).toISOString(), '2026-12-21T18:29:00.000Z')
  assert.equal(cutoffMoment('2026-12-22').dateOnly, true)
  assert.equal(cutoffMoment('2026-12-22T18:00:00+05:30').dateOnly, false)
  assert.equal(cutoffMoment(null), null)
})

t('SI today, not ticked: urgent; ticked: nothing', () => {
  const a = run({ si: '2026-12-21' })
  assert.equal(a.length, 1); assert.equal(a[0].kind, 'si'); assert.equal(a[0].stage, 'd1')
  assert.match(alertLine(a[0], NOW), /^SI cut-off today: SI not received yet$/)
  assert.equal(run({ si: '2026-12-21' }, facts({ ticks: new Set(['lc_si']) })).length, 0)
})

t('stages: 2 days d2, 3 days d3, 5 days nothing', () => {
  assert.equal(run({ si: '2026-12-23T10:00:00+05:30' })[0].stage, 'd2')
  assert.equal(run({ si: '2026-12-24T10:00:00+05:30' })[0].stage, 'd3')
  assert.equal(run({ si: '2026-12-26T10:00:00+05:30' }).length, 0)
})

t('missed stays 14 days, then drops', () => {
  const a = run({ si: '2026-12-19T18:00:00+05:30' })
  assert.equal(a[0].stage, 'missed'); assert.match(whenText(a[0], NOW), /^missed on 19 Dec/)
  assert.equal(run({ si: '2026-12-01T18:00:00+05:30' }).length, 0)
})

t('VGM: part declared, all declared, tick', () => {
  const a = run({ vgm: '2026-12-22' }, facts({ vgmBoxes: new Set(['ABCU1234567']) }))
  assert.equal(a[0].missing, 'VGM for 1 of 2 boxes')
  assert.match(whenText(a[0], NOW), /^tomorrow$/)
  assert.equal(run({ vgm: '2026-12-22' }, facts({ vgmBoxes: new Set(['ABCU1234567', 'ABCU7654321']) })).length, 0)
  assert.equal(run({ vgm: '2026-12-22' }, facts({ ticks: new Set(['lc_vgm']) })).length, 0)
})

t('gate: needs every box gated in; boxes not nominated count as not gated in; CY stands in for gate close', () => {
  assert.equal(run({ gateClose: '2026-12-22' }, facts({ gatedIn: new Set(['ABCU1234567']) }))[0].missing, '1 of 2 boxes not gated in')
  assert.equal(run({ gateClose: '2026-12-22' }, facts({ gatedIn: new Set(['ABCU1234567', 'ABCU7654321']) })).length, 0)
  assert.equal(run({ gateClose: '2026-12-22', boxQty: 3 }, facts({ gatedIn: new Set(['ABCU1234567', 'ABCU7654321']) }))[0].missing, '1 of 3 boxes not gated in')
  assert.equal(run({ cyCutoff: '2026-12-22' })[0].kind, 'gate')
  assert.equal(run({ gateClose: '2026-12-22', boxNos: [], boxQty: 0 })[0].missing, 'no boxes on the booking yet')
})

t('nothing for imports, cancelled, sailed, closed', () => {
  assert.equal(run({ si: '2026-12-21', direction: 'Import' }).length, 0)
  assert.equal(run({ si: '2026-12-21', cancelled: true }).length, 0)
  assert.equal(run({ si: '2026-12-21', status: 'Sailed' }).length, 0)
  assert.equal(run({ si: '2026-12-21' }, facts({ sailed: true })).length, 0)
  assert.equal(run({ si: '2026-12-21' }, facts({ ticks: new Set(['lc_close']) })).length, 0)
})

t('hours left for timed cut-offs, and the key changes by stage', () => {
  const a = run({ si: '2026-12-21T17:00:00+05:30' })
  assert.match(whenText(a[0], NOW), /^in 5 hours/)
  const b = run({ si: '2026-12-23T17:00:00+05:30' })
  assert.notEqual(a[0].key, b[0].key)
})

t('all three, soonest first', () => {
  const a = run({ si: '2026-12-23', vgm: '2026-12-22', gateClose: '2026-12-21T20:00:00+05:30' })
  assert.deepEqual(a.map((x) => x.kind), ['gate', 'vgm', 'si'])
  assert.equal(missingFor('si', base, facts()), 'SI not received yet')
})

console.log(`${n} Kinetic cut-off tests passed`)
