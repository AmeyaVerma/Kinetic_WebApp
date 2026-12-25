// Where a paper belongs, the freight certificate's lines, odd lifecycle dates and vessel date moves. node tests/documents/filing.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const src = readFileSync(new URL('../../src/lib/docFiling.ts', import.meta.url), 'utf8')
const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText
const m = await import('data:text/javascript,' + encodeURIComponent(js))

for (const [t, want] of [['DRAFT - NON NEGOTIABLE', true], ['B/L Draft\nCopy', true], ['as per draft survey report', false], ['COPY - NON NEGOTIABLE', false], ['DRAUGHT 12M', false], ['', false], [null, false]]) assert.equal(m.printsDraft(t), want, String(t))
for (const [t, want] of [['H701583231_Draft.pdf', true], ['BL-DRAFT-EBKG1.pdf', true], ['BL_Draft_Attach_List-EBKG1-NSPC_1_.pdf', true], ['H701595900_Copy.pdf', false], ['Draftsman.pdf', false], ['x.draft', false]]) assert.equal(m.nameSaysDraft(t), want, t)
assert.deepEqual(['HBL', 'MBL', 'DO'].map(m.draftSlotOf), ['HBL_DRAFT', 'MBL_DRAFT', null])
for (const [t, want] of [['83649586_ADVICE_PAYMENT_SUCCESS.pdf', true], ['Payment advice 12.pdf', true], ['NEFT_123.jpg', true], ['Payment receipt.pdf', true], ['Form 16A Q3.pdf', false], ['TDS payment advice.pdf', false], ['TDS certificate.pdf', false], ['declaration.pdf', false], ['payment.pdf', false]]) assert.equal(m.looksLikePaymentAdvice(t), want, t)

// one line for each container type, USD only, zero left out, amount = rate x containers
const lines = m.freightFromSell([{ container_type: "20GP'", quantity: 10, currency: 'USD', sell_rate: 1075 }, { container_type: '40HC', quantity: 2, currency: 'USD', sell_rate: '1500.5' }, { container_type: '20GP', quantity: 1, currency: 'EUR', sell_rate: 9 }, { container_type: '20GP', quantity: 1, currency: 'USD', sell_rate: 0 }], 'Izmir to Nhava Sheva')
assert.deepEqual(lines, [
  { description: 'Ocean freight, Izmir to Nhava Sheva', basis: "Per 20' container", qty: '10', currency: 'USD', rate: '1,075.00', amount: '10,750.00' },
  { description: 'Ocean freight, Izmir to Nhava Sheva', basis: "Per 40' container", qty: '2', currency: 'USD', rate: '1,500.50', amount: '3,001.00' }])
assert.deepEqual(m.freightFromSell([], 'x'), [])

const odd = (c, on, d) => m.oddTickDate(c, on, d)
assert.match(odd('imp_on_board', '2026-12-13', { etd: '2026-12-18' }), /before the ETD of 18\/12\/2026/)
assert.equal(odd('imp_on_board', '2026-12-18', { etd: '2026-12-18' }), null)
assert.match(odd('imp_discharged', '2026-11-30', { discharged: ['2026-12-03', '2026-12-02'] }), /last container was discharged on 03\/12\/2026/)
assert.equal(odd('imp_discharged', '2026-11-30', { discharged: ['2026-12-03', null] }), null)
assert.equal(odd('imp_discharged', '2026-11-30', {}), null)
assert.match(odd('imp_do_release_cha', '2026-12-05', { doReceived: '2026-12-15' }), /before the DO was received/)
assert.match(odd('imp_job_order', '2026-12-21', { arrival: '2026-12-13' }), /after the arrival/)
assert.equal(odd('imp_odex_filing', '2026-12-21', { arrival: '2026-12-13' }), null)

const own = { kind: 'upload', slot: 'MBL', uploaded_by: 'a' }, no = { id: 'b', admin: false, accounts: false, remove: false }
assert.equal(m.mayTakeOff(own, { ...no, id: 'a' }), true)
assert.equal(m.mayTakeOff(own, no), false)
assert.equal(m.mayTakeOff(own, { ...no, remove: true }), true)
assert.equal(m.mayTakeOff({ ...own, slot: 'TDS_LETTER' }, { ...no, remove: true }), false)
assert.equal(m.mayTakeOff({ ...own, slot: 'LINE_LOCAL_INV' }, { ...no, accounts: true }), true)
assert.equal(m.mayTakeOff({ ...own, kind: 'issued' }, { ...no, id: 'a' }), false)
assert.equal(m.mayTakeOff({ ...own, uploaded_by: null }, { ...no, id: undefined }), false)

const mv = m.dateMoves([
  { at: 'a', who: 'x', what: 'POD ETA', before: '2026-12-10', after: '2026-12-15' }, { at: 'b', who: 'x', what: 'POL ETD', before: '2026-12-10', after: '2026-12-08' },
  { at: 'c', who: 'x', what: 'POD ETA', before: null, after: '2026-12-10' }, { at: 'd', who: 'x', what: 'Vessel', before: 'A', after: 'B' }, { at: 'e', who: 'x', what: 'POD ETA', before: '2026-12-10', after: '2026-12-10' }])
assert.deepEqual(mv.map((x) => x.days), [5, -2])
console.log('document filing: ok')
