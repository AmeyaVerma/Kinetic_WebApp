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
// Phase 10 give-backs (G2, G4, G5, G9, G12, G15)
assert.equal(s.rateDifferenceOwed(920, 950, 4), 120)                       // G7: agent rate 920, line billed 950, 4 containers
assert.equal(s.rateDifferenceOwed(950, 950, 4), null); assert.equal(s.rateDifferenceOwed(960, 950, 4), null)   // equal or lower: no row
assert.equal(s.daysOwed(5, 20), 100)                                        // G10: Detention 5 days x 20
assert.equal(s.givebackStatus('Draft'), 'Draft'); assert.equal(s.givebackStatus('Reopened'), 'Draft'); assert.equal(s.givebackStatus('Finalised'), 'Finalised'); assert.equal(s.givebackStatus('Completed'), 'Settled')
const G = (o) => ({ id: o.id, soa_id: 'm1', agent_id: 'a1', booking_id: null, booking_ref: null, container_no: null, type: 'Rate difference', containers: 1, agent_rate: null, line_billed_rate: null, days: null, rate_per_day: null, reason: null, owed_amount: 0, line_invoice_no: null, invoice_file_path: null, matched: false, dispute_status: 'Agreed', dispute_note: null, original_month: null, carried_from_id: null, ...o })
const gbs = [G({ id: 'g1', booking_id: 's1', owed_amount: 120, matched: true }), G({ id: 'g2', owed_amount: 30 }), G({ id: 'g3', booking_id: 's2', owed_amount: 50, matched: true, dispute_status: 'Disputed', dispute_note: 'x' })]
const sg = s.summarise(lines, 588.88, gbs, 200)
assert.equal(sg.giveBacks, 150); assert.equal(sg.disputed, 50); assert.equal(sg.broughtForward, 200)   // Disputed is not deducted (G12)
assert.equal(sg.net, Math.round((310 - 60 + 588.88 + 200 - 150) * 100) / 100)                         // collections - expenses + previous + brought forward - give-backs
assert.equal(s.summarise(lines, 588.88).net, 838.88)                        // no give-backs: unchanged
const inp2 = { ...inp, givebacks: gbs }
const f2 = { year: '2026' }
const gAgreed = s.filterGivebacks(inp2, f2); assert.equal(gAgreed.length, 2)         // the Disputed row is out
const rows2 = s.reportRows(inp2, f2)
assert.equal(rows2.find((r) => r.ref === 'B1').giveback, 120); assert.equal(rows2.find((r) => r.ref === 'B1').profit, 210 - 50 + 120)   // G4: profit = collections - expenses + give-backs
assert.equal(rows2.find((r) => r.ref === 'B1').perContainer, (210 - 50 + 120) / 2)                                                       // per container
const card2 = s.cardTotals(s.filterLines(inp2, f2), rows2, gAgreed)
assert.equal(card2.giveback, 150); assert.equal(card2.profit, 250 + 150)                                                                  // the unmatched give-back counts in the totals only (G4.5)
assert.equal(s.reportTotals(rows2).giveback, 120)                                                                                         // ... and not in the shipment rows
assert.deepEqual(s.givebacksByAgent(inp2, gAgreed).map((x) => [x.agent, x.total]), [['Lotus', 150]])
// G15: a late line and a prior-period give-back keep their original month for reporting
const late = { ...inp2, lines: [...lines, L({ id: '9', ff_shipment_id: 's1', billed_usd: 40, original_month: '2026-05-01' })], givebacks: [...gbs, G({ id: 'g9', owed_amount: 10, original_month: '2026-05-01', type: 'Prior period', booking_id: 's1' })] }
assert.equal(s.filterLines(late, { from: '2026-05', to: '2026-05' }).length, 1)
assert.equal(s.filterGivebacks(late, { from: '2026-05', to: '2026-05' }).length, 1)
assert.equal(s.filterLines(late, { from: '2026-10', to: '2026-10' }).length, 4)
console.log('soa kpi: ok')
