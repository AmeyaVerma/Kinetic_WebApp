// 17 Dec: party ledger (running balance, opening balance) and GST treatment rules
import assert from 'node:assert/strict'
import { buildLedger, drCr, erpEntries } from '../../src/lib/partyLedger.ts'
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
console.log(`ledger: ${n} checks passed`)
