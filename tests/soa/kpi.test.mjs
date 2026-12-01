// SOA definitions (Phase 9): summary, card totals, matched-only shipment rows. Pure counting, no database.
import assert from 'node:assert/strict'
import * as s from '../../src/lib/soa.ts'
import * as sec from '../../src/lib/soaSections.ts'

const L = (o) => ({ id: o.id, month_id: 'm1', agent_id: 'a1', ff_shipment_id: null, section: 'A', kind: 'collection', charge: 'THC', container: '20', qty: 1, billed_usd: 100, agreed_usd: 100, status: 'Matching', source: 'typed', note: null, port: 'Sohar', bl_no: null, upload_id: null, source_row: null, ...o })
const lines = [
  L({ id: '1', ff_shipment_id: 's1', billed_usd: 210, agreed_usd: 200, status: 'Above agreed' }),
  L({ id: '2', ff_shipment_id: 's1', kind: 'expense', billed_usd: 50 }),
  L({ id: '3', section: 'B', ff_shipment_id: 's2', billed_usd: 100, port: 'Jebel Ali' }),
  L({ id: '4', section: 'E', kind: 'expense', billed_usd: 10, status: 'Not matched', agreed_usd: null, source: 'uploaded' }),
]
const sum = s.summarise(lines, 588.88)
assert.equal(sum.collections, 310); assert.equal(sum.expenses, 60); assert.equal(sum.balance, 250); assert.equal(sum.net, 838.88)
assert.equal(sum.rows.find((r) => r.section === 'E').expenses, 10)
assert.equal(sum.rows.find((r) => r.section === 'A').review, 1)             // Above agreed
assert.equal(sum.rows.find((r) => r.section === 'E').review, 1)             // Not matched is reviewed too
const c = s.statusCounts(lines)
assert.deepEqual([c.matching, c.above, c.noRate, c.notMatched], [2, 1, 0, 1])
const port = s.summarise(lines.filter((l) => l.port === 'Jebel Ali'), 588.88)
assert.equal(port.collections, 100)
const inp = { lines, months: new Map([['m1', { month: '2026-10-01', agentId: 'a1' }]]), shipments: new Map([['s1', { ref: 'B1', pol: 'Sohar', containers: 2 }], ['s2', { ref: 'B2', pol: 'Jebel Ali', containers: 1 }]]), agents: new Map([['a1', 'Lotus']]) }
const rows = s.reportRows(inp, { year: '2026' })
assert.equal(rows.length, 2)                                                  // the unmatched line has no shipment row
const card = s.cardTotals(s.filterLines(inp, { year: '2026' }), rows)
assert.equal(card.collections, 310); assert.equal(card.expenses, 60); assert.equal(card.profit, 250)  // cards count every line
assert.equal(card.notMatched, 1)
assert.equal(card.avgPerContainer, Math.round(((210 - 50 + 100) / 3) * 10) / 10)                    // matched shipments only: 260 / 3 containers
// periods (I13): month, calendar quarter, financial year April to March, calendar year
assert.deepEqual(s.periodRange('month', '2026', '11'), { from: '2026-11', to: '2026-11' })
assert.deepEqual(s.periodRange('quarter', '2026', '11'), { from: '2026-10', to: '2026-12' })
assert.deepEqual(s.periodRange('fy', '2026', '11'), { from: '2026-04', to: '2027-03' })
assert.deepEqual(s.periodRange('fy', '2027', '02'), { from: '2026-04', to: '2027-03' })   // February 2027 is in FY 2026-27
assert.deepEqual(s.periodRange('year', '2026', ''), { from: '2026-01', to: '2026-12' })
assert.equal(s.filterLines(inp, { from: '2026-04', to: '2027-03' }).length, 4)
assert.equal(s.filterLines(inp, { from: '2026-11', to: '2026-12' }).length, 0)
// section rows: one row per B/L, a column per charge, the worst check wins
const X = (o) => L({ section: 'A', bl_no: 'BL1', container_no: 'CSQU3054383', invoice_no: null, extra: { row: 'r1', pol: 'Sohar' }, overhead: false, accepted: false, accept_reason: null, overhead_reason: null, ...o })
const rws = sec.sectionRows('A', [X({ id: 'a', charge: 'Freight', billed_usd: 500 }), X({ id: 'b', charge: 'THC', billed_usd: 120, status: 'Above agreed' }), X({ id: 'c', charge: 'Slot', kind: 'expense', billed_usd: 200 }), X({ id: 'd', charge: 'Mystery', billed_usd: 5, extra: { row: 'r1' } })])
assert.equal(rws.length, 1); assert.equal(rws[0].money.c_freight, 500); assert.equal(rws[0].money.c_thc, 120); assert.equal(rws[0].money.e_slot, 200)
assert.equal(rws[0].other.collection, 5); assert.equal(rws[0].net, 425); assert.equal(rws[0].total, 825)
assert.equal(rws[0].info.bl_no, 'BL1'); assert.equal(rws[0].info.pol, 'Sohar'); assert.equal(sec.checkLabel(rws[0].worst), 'OVER')
assert.equal(sec.checkLabel('Above agreed', true), 'ACCEPTED'); assert.equal(sec.checkLabel('Below agreed'), 'UNDER'); assert.equal(sec.checkLabel('No agreed rate'), 'NO RATE')
console.log('soa kpi: ok')
