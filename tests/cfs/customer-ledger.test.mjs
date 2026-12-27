// Fedrex: a customer's ledger. Made-up names and amounts. Run: node tests/cfs/customer-ledger.test.mjs
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
registerHooks({ resolve: (s, c, n) => { try { return n(s, c) } catch (e) { if (s.startsWith('.')) return n(s + '.ts', c); throw e } } })
const { customerLedger } = await import('../../src/lib/cfs/customerLedger.ts'); const { buildLedger } = await import('../../src/lib/partyLedger.ts')
const inv = (id, status, total, paid, o = {}) => ({ id, invoice_no: `T/${id}`, proforma_no: `P/${id}`, invoice_date: '2026-11-10', status, total, paid_amount: paid, deleted_at: null, ...o })
const rc = (invoice_id, amount, o = {}) => ({ invoice_id, received_on: '2026-11-12', mode: 'IMPS', reference: 'U1', amount, tds_amount: 0, advance_id: null, voided_at: null, ...o })
const adv = (id, amount, o = {}) => ({ id, adv_no: `FAD/${id}`, kind: 'advance', of_id: null, received_on: '2026-11-01', mode: 'IMPS', reference: 'A', amount, voided_at: null, ...o })
const note = (invoice_id, kind, total, status = 'approved') => ({ invoice_id, kind, total, status, note_no: 'N', note_date: '2026-11-15' })
const closing = (c) => buildLedger(c.entries, null, '2026-04-01', '2027-03-31').closing
const check = (c, want, what) => { const { owes, held, proforma, extra, net } = c; assert.deepEqual({ owes, held, proforma, extra, net }, want, what); assert.equal(closing(c), net, `${what}: the lines add up to the figures on top`) }

check(customerLedger([inv('1', 'issued', 1000, 0)], [], [], []), { owes: 1000, held: 0, proforma: 0, extra: 0, net: 1000 }, 'unpaid')
check(customerLedger([inv('1', 'issued', 1000, 600)], [], [rc('1', 600, { advance_id: 'a' })], [adv('a', 900)]), { owes: 400, held: 300, proforma: 0, extra: 0, net: 100 }, 'paid from the advance: one credit, not two')
assert.equal(customerLedger([inv('1', 'issued', 1000, 600)], [], [rc('1', 600, { advance_id: 'a' })], [adv('a', 900)]).entries.filter((e) => e.credit).length, 1)
check(customerLedger([inv('1', 'draft', 1000, 1000)], [], [rc('1', 980, { tds_amount: 20 })], []), { owes: 0, held: 0, proforma: 1000, extra: 0, net: -1000 }, 'a paid proforma is credit until the tax invoice')
check(customerLedger([inv('1', 'issued', 1000, 1000)], [], [rc('1', 980, { tds_amount: 20 })], []), { owes: 0, held: 0, proforma: 0, extra: 0, net: 0 }, 'TDS counts as paid')
check(customerLedger([inv('1', 'cancelled', 1000, 500), inv('2', 'cancelled', 1000, 200)], [note('1', 'credit', 50)], [rc('1', 500), rc('2', 200, { advance_id: 'a' })], [adv('a', 900)]), { owes: 0, held: 900, proforma: 0, extra: 500, net: -1400 }, 'cancelled: the money is still the customer’s')
check(customerLedger([inv('1', 'issued', 1000, 1000), inv('2', 'issued', 500, 0)], [note('1', 'credit', 100), note('2', 'debit', 50), note('2', 'credit', 400, 'pending')], [rc('1', 1000)], []), { owes: 550, held: 0, proforma: 0, extra: 100, net: 450 }, 'notes; one not approved counts for nothing')
check(customerLedger([], [], [], [adv('a', 900, { kind: 'deposit' }), adv('r', 250.5, { kind: 'refund', of_id: 'a' }), adv('v', 70, { voided_at: 'x' })]), { owes: 0, held: 649.5, proforma: 0, extra: 0, net: -649.5 }, 'given back, voided')
check(customerLedger([inv('1', 'issued', 1000, 0)], [], [rc('1', 1000, { voided_at: 'x' }), rc('other', 77)], []), { owes: 1000, held: 0, proforma: 0, extra: 0, net: 1000 }, 'a voided payment and another customer’s payment are not in it')
console.log('Fedrex customer ledger: passed')
