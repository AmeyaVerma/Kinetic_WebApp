// 17 Dec: party ledger (running balance, opening balance) and GST treatment rules
import assert from 'node:assert/strict'
import { buildLedger, compareLedgers, customerStanding, drCr, erpEntries, zohoListedTotal, zohoOwnBalance, zohoStanding } from '../../src/lib/partyLedger.ts'
import { GST_TREATMENTS, gstTreatmentProblem, suggestGstTreatment } from '../../src/lib/gstTreatment.ts'

let n = 0
const t = (name, fn) => { fn(); n++; console.log('ok', name) }

t('ten Zoho GST treatments', () => assert.equal(GST_TREATMENTS.length, 10))
t('suggest: foreign party is Overseas', () => assert.equal(suggestGstTreatment({ country: 'Turkey', gstin: '', customerType: 'Business' }), 'overseas'))
t('suggest: GSTIN means registered regular', () => assert.equal(suggestGstTreatment({ country: 'India', gstin: '27AABCU9603R1ZM', customerType: 'Business' }), 'business_gst'))
t('suggest: individual without GSTIN is consumer', () => assert.equal(suggestGstTreatment({ country: 'India', gstin: '', customerType: 'Individual' }), 'consumer'))
t('problem: registered without GSTIN', () => assert.ok(gstTreatmentProblem('business_gst', '', 'India')))
t('no problem: overseas without GSTIN', () => assert.equal(gstTreatmentProblem('overseas', '', 'Turkey'), null))

const docs = [
  { kind: 'Sales invoice', date: '2026-05-10', ref: 'INV-1', booking: 'RKSF1', currency: 'INR', amount: 1000, amount_inr: 1000, utr: null },
  { kind: 'Receipt', date: '2026-05-20', ref: 'RCPT-1', booking: null, currency: 'INR', amount: 600, amount_inr: 600, utr: 'UTR9' },
  { kind: 'Vendor bill', date: '2026-05-21', ref: 'BILL-1', booking: null, currency: 'USD', amount: 10, amount_inr: 850, utr: null },
  { kind: 'Payment made', date: '2026-06-01', ref: 'PAY-1', booking: null, currency: 'INR', amount: 850, amount_inr: 850, utr: null },
  { kind: 'Credit note', date: '2026-03-15', ref: 'CN-0', booking: null, currency: 'INR', amount: 100, amount_inr: 100, utr: null },
]
t('running balance and closing', () => {
  const l = buildLedger(erpEntries(docs), { amount: 0, date: null }, '2026-04-01', '2026-12-31')
  // opening includes the March credit note: -100
  assert.equal(l.opening, -100)
  assert.deepEqual(l.rows.map((r) => r.balance), [900, 300, -550, 300])
  assert.equal(l.closing, 300)
  assert.equal(l.totalDebit, 1850)
  assert.equal(l.totalCredit, 1450)
})
t('opening balance swallows earlier documents', () => {
  const l = buildLedger(erpEntries(docs), { amount: 5000, date: '2026-05-15' }, '2026-04-01', '2026-12-31')
  assert.equal(l.insideOpening, 2)
  assert.equal(l.rows[0].kind, 'Opening balance')
  assert.equal(l.closing, 5000 - 600 - 850 + 850)
})
t('Dr/Cr wording', () => { assert.match(drCr(1200), /Dr$/); assert.match(drCr(-5), /Cr$/) })

// 19 Dec (change 4, SQL 1540): new kinds and ERP beside Zoho
t('new kinds: TDS and advance paid are debits, advance received and write-off are credits, a journal keeps its side', () => {
  const e = erpEntries([
    { kind: 'TDS deducted', date: '2026-06-01', ref: 'B1', amount_inr: 200 },
    { kind: 'Advance paid', date: '2026-06-01', ref: 'A1', amount_inr: 500, unapplied_inr: 500 },
    { kind: 'Advance received', date: '2026-06-01', ref: 'A2', amount_inr: 700, unapplied_inr: 0 },
    { kind: 'Write-off', date: '2026-06-01', ref: 'W', amount_inr: 3 },
    { kind: 'Journal', date: '2026-06-01', ref: 'J1', amount_inr: 9, side: 'Dr' },
    { kind: 'Journal', date: '2026-06-01', ref: 'J2', amount_inr: 4, side: 'Cr' },
  ])
  assert.deepEqual(e.map((x) => x.debit > 0 ? 'Dr' : 'Cr'), ['Dr', 'Dr', 'Cr', 'Cr', 'Dr', 'Cr'])
  assert.match(e[1].note, /Unapplied ₹500\.00/)
  assert.match(e[2].note, /Fully applied/)
})
t('matched-by note shows for name and GSTIN matches only', () => {
  const e = erpEntries([{ kind: 'Vendor bill', date: '2026-06-01', ref: 'B', amount_inr: 10, matched_by: 'Name' }, { kind: 'Vendor bill', date: '2026-06-01', ref: 'C', amount_inr: 10, matched_by: 'Agent linked to this party' }])
  assert.match(e[0].note, /Matched by name/); assert.equal(e[1].note, null)
})
const erpSide = [
  { kind: 'Sales invoice', date: '2026-05-10', ref: 'RKS/INV/1', alt_ref: 'INV-0001', amount_inr: 1000, id: 'i1' },
  { kind: 'Receipt', date: '2026-05-20', ref: 'Receipt for RKS/INV/1', amount_inr: 600, utr: 'UTR 99', id: 'r1' },
  { kind: 'Receipt', date: '2026-05-25', ref: 'Receipt for RKS/INV/1', amount_inr: 100, zoho_id: 'zp7', id: 'r2' },
  { kind: 'Vendor bill', date: '2026-05-21', ref: 'VB-77', alt_ref: 'RKS/BILL/3', amount_inr: 1000, id: 'b1' },
  { kind: 'TDS deducted', date: '2026-05-21', ref: 'VB-77', amount_inr: 20, id: 'b1' },
  { kind: 'Advance received', date: '2026-06-02', ref: 'Advance from party', amount_inr: 5000, unapplied_inr: 5000, id: 'a1' },
  { kind: 'Debit note', date: '2026-06-03', ref: 'RKS/DN/1', amount_inr: 250, id: 'd1' },
]
const zohoSide = [
  { kind: 'Sales invoice', date: '2026-05-10', ref: 'INV-0001', amount_inr: 1000, zid: 'zi1' },
  { kind: 'Receipt', date: '2026-05-21', ref: 'PAY-5', amount_inr: 600, utr: 'utr99', zid: 'zp5' },
  { kind: 'Receipt', date: '2026-05-25', ref: 'PAY-7', amount_inr: 90, zid: 'zp7' },
  { kind: 'Bank charges', date: '2026-05-25', ref: 'PAY-7', amount_inr: 10, zid: 'zp7' },
  { kind: 'Vendor bill', date: '2026-05-21', ref: 'VB-77', amount_inr: 980, zid: 'zb1' },
  { kind: 'Receipt', date: '2026-06-04', ref: 'PAY-9', amount_inr: 5000.4, zid: 'zp9' },
  { kind: 'Journal', date: '2026-06-10', ref: 'JRN-1', amount_inr: 75, side: 'Dr', zid: 'zj1' },
]
t('compare pairs by Zoho number, UTR, Zoho id, TDS-net bill and amount + date', () => {
  const c = compareLedgers(erpSide, zohoSide, { amount: 0, date: null }, '2026-04-01', '2026-12-31')
  const by = (ref) => c.rows.find((r) => r.ref === ref)
  assert.equal(by('RKS/INV/1').status, 'same')
  assert.equal(by('RKS/INV/1').zohoRef, 'INV-0001')
  const rec = c.rows.filter((r) => r.kind === 'Receipt' && r.erp != null)
  assert.equal(rec[0].status, 'same'); assert.equal(rec[0].zohoRef, 'PAY-5')
  assert.equal(rec[1].zohoRef, 'PAY-7'); assert.equal(rec[1].status, 'same'); assert.match(rec[1].how, /bank charges/) // ERP holds the full 100: Zoho's 90 + 10 bank charges fold in
  assert.equal(by('VB-77').status, 'same'); assert.match(by('VB-77').how, /Net of TDS/)
  assert.equal(c.rows.find((r) => r.kind === 'Advance received').zohoRef, 'PAY-9')
  assert.equal(by('RKS/DN/1').status, 'erp-only')
  assert.equal(c.rows.find((r) => r.kind === 'Journal').status, 'zoho-only')
  assert.equal(c.rows.find((r) => r.kind === 'Bank charges'), undefined)
  assert.equal(c.counts['erp-only'], 1); assert.equal(c.counts['zoho-only'], 1)
  // the closings differ by exactly what the rows say
  assert.equal(c.difference, Math.round(c.rows.reduce((s, r) => s + r.diff, 0) * 100) / 100)
})
t('bank charges only in Zoho show as their own line when the ERP holds the net amount', () => {
  const c = compareLedgers([{ ...erpSide[2], amount_inr: 90 }], zohoSide.slice(2, 4), { amount: 0, date: null }, '2026-04-01', '2026-12-31')
  assert.equal(c.rows.find((r) => r.kind === 'Receipt').status, 'same')
  assert.equal(c.rows.find((r) => r.kind === 'Bank charges').status, 'zoho-only')
})
t('compare leaves out lines inside the opening balance', () => {
  const c = compareLedgers(erpSide, zohoSide, { amount: 100, date: '2026-05-31' }, '2026-04-01', '2026-12-31')
  assert.ok(c.rows.every((r) => r.date > '2026-05-31'))
})
t('Zoho own balance and listed total', () => {
  assert.equal(zohoOwnBalance({ outstanding_receivable: 1000, unused_credits_receivable: 200, outstanding_payable: 300, unused_credits_payable: 50 }), 550)
  assert.equal(zohoOwnBalance({}), null)
  assert.equal(zohoListedTotal([{ kind: 'Sales invoice', amount_inr: 100 }, { kind: 'Receipt', amount_inr: 40 }]), 60)
})
const INV = (o = {}) => ({ kind: 'Sales invoice', date: '2026-06-01', ref: 'I1', currency: 'INR', amount: 1000, amount_inr: 1000, open_amount: 1000, ...o })
const same3 = (docs, owes, free, op = null) => { const s = customerStanding(docs, op); assert.deepEqual([s.owes, s.free, s.net], [owes, free, Math.round((owes - free) * 100) / 100]); assert.equal(s.net, buildLedger(erpEntries(docs.filter((d) => !/^Vendor|paid|made/.test(d.kind))), op, '2000-01-01', '2099-12-31').closing) }
t('standing: unpaid, part paid, paid', () => { same3([INV()], 1000, 0); same3([INV({ open_amount: 400 }), { kind: 'Receipt', date: '2026-06-05', ref: 'R', amount_inr: 600 }], 400, 0); same3([INV({ open_amount: 0 }), { kind: 'Receipt', date: '2026-06-05', ref: 'R', amount_inr: 1000 }], 0, 0); same3([], 0, 0) })
t('standing: an advance counts once, before and after it is used', () => {
  const adv = (left) => ({ kind: 'Advance received', date: '2026-05-01', ref: 'A', amount_inr: 700, unapplied_inr: left })
  same3([adv(700)], 0, 700); same3([INV(), adv(700)], 1000, 700); same3([INV({ open_amount: 700 }), adv(400)], 700, 400); same3([INV({ open_amount: 300 }), adv(0)], 300, 0)
})
t('standing: paid too much, also in dollars; a credit note; an opening balance', () => {
  same3([INV({ open_amount: -200 }), { kind: 'Receipt', date: '2026-06-05', ref: 'R', amount_inr: 1200 }], 0, 200)
  same3([INV({ currency: 'USD', amount: 100, amount_inr: 8500, open_amount: -10 }), { kind: 'Receipt', date: '2026-06-05', ref: 'R', amount_inr: 9350 }, INV({ ref: 'I2' })], 1000, 850)
  same3([INV({ open_amount: 750 }), { kind: 'Credit note', date: '2026-06-09', ref: 'C', amount_inr: 250 }], 750, 0)
  same3([INV({ open_amount: 0 }), { kind: 'Receipt', date: '2026-06-05', ref: 'R', amount_inr: 1000 }, { kind: 'Credit note', date: '2026-06-09', ref: 'C', amount_inr: 250 }], 0, 250)
  same3([INV()], 1500, 0, { amount: 500, date: '2026-04-01' }); same3([], 0, 500, { amount: -500, date: '2026-04-01' }); same3([INV()], 500, 0, { amount: 500, date: '2026-06-30' })
})
t('standing: bills of the customer to us are left out; Zoho gives its own', () => {
  same3([INV(), { kind: 'Vendor bill', date: '2026-06-01', ref: 'V', amount_inr: 9000, open_amount: 9000 }, { kind: 'Advance paid', date: '2026-06-01', ref: 'P', amount_inr: 50, unapplied_inr: 50 }], 1000, 0)
  assert.deepEqual(zohoStanding({ outstanding_receivable: 1000, unused_credits_receivable: 1200 }), { owes: 1000, free: 1200, net: -200, advances: 0 }); assert.equal(zohoStanding({}), null)
})
console.log(`ledger: ${n} checks passed`)
