// SOA definitions (Phase 9): summary, card totals, matched-only shipment rows. Pure counting, no database.
import assert from 'node:assert/strict'
import * as s from '../../src/lib/soa.ts'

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
console.log('soa kpi: ok')
