import assert from 'node:assert'
import { rksDocFromInvoice } from '../../src/lib/pdf/rksDoc.ts'
import { totalsOf } from '../../src/lib/ffDocMath.ts'
import { isoFromTyped } from '../../src/lib/ffDocs.ts'
import { buildOpDocSnapshot, croGroup, croNoWithVersion, docNotes } from '../../src/lib/pdf/opDocSnapshot.ts'
import { igmRows } from '../../src/pages/kinetic/klRelease.ts'
import { blCount, tdrTable } from '../../src/pages/kinetic/klTdr.ts'
import { ourSoaFiles } from '../../src/pages/kinetic/klSoa.ts'
import { fitColumns, tableScale, columnNeeds } from '../../src/lib/pdf/templates/docKit.tsx'
import { measure } from '../../src/lib/pdf/templates/fitText.ts'
import { monthFigures } from '../../src/lib/customerSoaPdf.tsx'
const eq = assert.deepStrictEqual, ok = assert.ok

// a USD invoice: the rupee line prints the rate it was converted at
const line = (o) => ({ n: 1, name: 'X', narration: null, sac: '', qty: 1, uom: 'NOS', rate: 1, cur: 'USD', fcRate: 1, fx: 95.75, discount: 0, taxable: 1, gstRate: 0, cgst: 0, sgst: 0, igst: 0, tax: 0, amount: 1, ...o })
const inv = (o) => ({ title: 'PROFORMA INVOICE', proforma: true, currency: 'USD', invoiceRate: 95.75, exchangeRate: null, taxType: 'ZERO_RATED_LUT', lut: null, hold: false, rks: null, words: '', details: { number: 'TEST-1', date: '', booking: '', against: null, placeOfSupply: '' }, billTo: {}, company: { legalName: 'RKS TEST', addressLines: [], terms: [], bank: {} }, totals: {}, lines: [line(), line({ cur: 'INR', fcRate: 3500, fx: 1, amount: 36.55 })], ...o })
const pf = rksDocFromInvoice(inv())
eq(pf.lines.map((l) => [l.cur, l.fx]), [[null, 95.75], ['INR', 95.75]])
eq([pf.details[0][0], pf.sub, pf.docLabel, pf.detailsLabel], ['Proforma no.', 'Proforma, not a tax invoice', 'Proforma no.', 'Proforma details'])
const tax = rksDocFromInvoice(inv({ title: 'TAX INVOICE', proforma: false, currency: 'INR', invoiceRate: null, lines: [line(), line({ cur: 'INR', fx: 1 })] }))
eq(tax.lines.map((l) => [l.cur, l.fx]), [['USD', 95.75], [null, 1]], 'a rupee invoice is as before')
eq([tax.details[0][0], tax.sub, tax.bankTitle], ['Invoice no.', 'Original for recipient', 'Bank details for remittance'])
eq(rksDocFromInvoice(inv({ title: 'CREDIT NOTE', proforma: false })).bankTitle, 'Our bank details')

// dates typed by hand, and weights nobody gave
eq(isoFromTyped('05/01/2027'), '2027-01-05'); eq(isoFromTyped('31/02/2027'), '')
eq(totalsOf([{ container_no: 'A', packages: '2', gross: '', net: '' }]).gross, '')

// Kinetic papers
eq(croGroup({ qty: 2, sizeGroup: '40RF' }), '2X40RF')
eq([croNoWithVersion('B_CRO_5X20', 1), croNoWithVersion('B_CRO_5X20_V2', 2), croNoWithVersion('OLD-7', 2)], ['B_CRO_5X20', 'B_CRO_5X20_V2', 'OLD-7 version 2'])
const croPaper = (depot) => buildOpDocSnapshot({ docType: 'cro', booking: { bookingRef: 'B', croValidTill: '2026-12-06' }, company: {}, equipmentGroup: '1X20', masters: { depot: { name: 'BOOKING DEPOT' }, cro: { no: 'B_CRO_5X20', version: 1, qty: 5, sizeGroup: '20GP', validUntil: '2030-01-05', releasedTo: '', freeDays: 7, depot } } })
eq([croPaper({ name: 'CRO DEPOT' }), croPaper(null)].map((x) => [x.depotName, x.equipmentGroup, x.validTill, x.freeDays]), [['CRO DEPOT', '5X20GP', '05-01-2030', '7'], ['BOOKING DEPOT', '5X20GP', '05-01-2030', '7']])
const snap = (o) => ({ docType: 'can', containers: [{ grossWeight: '100', netWeight: '90', acceptUpto: '' }], freeDays: '14', ...o })
const bk = (o) => ({ etd: null, grossWeightKg: 100, netWeightKg: 90, ...o })
eq(docNotes(snap(), bk(), {}, '2026-12-28'), [])
ok(docNotes(snap(), bk({ etd: '2027-01-05' }), {}, '2026-12-28')[0].includes('not sailed'))
ok(docNotes(snap(), bk({ grossWeightKg: 120 }), {}, '2026-12-28')[0].includes('the booking says 120'))
ok(docNotes(snap({ docType: 'cro' }), bk(), {}, '2026-12-28')[0].includes('No CRO is issued'))
ok(docNotes(snap({ docType: 'cro' }), bk(), { cro: { validUntil: '2026-12-06' } }, '2026-12-28')[0].includes('has passed'))
eq(docNotes(snap({ docType: 'cro' }), bk(), { cro: { validUntil: '2027-01-10' } }, '2026-12-28'), [])

// house manifest and TDR: the booking's own numbers where no BL was made here
eq(igmRows([{ blNumber: null, hblNo: 'KLX1', bookingRef: 'B', igmNo: '1206816', igmDate: '2026-08-11' }]).map((r) => [r['HBL no'], r['Line IGM no'], r['IGM date']]), [['KLX1', '1206816', '2026-08-11']])
eq(igmRows([{ blNumber: 'KLX2', hblNo: 'KLX1', manifestRef: '9', manifestDate: null, igmNo: '1206816', igmDate: '2026-08-11' }]).map((r) => [r['HBL no'], r['Line IGM no'], r['IGM date']]), [['KLX2', '9', '']], 'a number filed on the BL never gets the date of another')
const bls = [{ booking_id: '1', ref: 'B1', bl_id: null, bl_no: null, bl_status: null, hbl_no: 'KLX9', boxes: 1, box_text: '1X20GP' }, { booking_id: '2', ref: 'B2', bl_id: 'x', bl_no: 'KLX8', bl_status: 'Draft', hbl_no: 'KLX8', boxes: 1, box_text: '1X20GP' }, { booking_id: '3', ref: 'B3', bl_id: null, bl_no: null, bl_status: null, boxes: 1, box_text: '1X20GP' }]
eq(tdrTable(bls).rows.map((r) => r.bl), ['KLX9', 'BL not issued yet', 'BL not issued yet']); eq(blCount({ bls }), 2)

// agent SOA: our own sheet is in rupees, and a date or booking number is never broken
eq(ourSoaFiles({ bookings: [], lines: [], balance: { net: 0, brought: [], left: 0 }, currency: 'USD', month: '2026-11-01', agent: {} }, []).map((s) => s.currency), [undefined, undefined, undefined])
const cols = [['Booking date', 11], ['Booking no.', 18], ['Job', 9], ['POL', 15], ['POD', 15], ['Containers', 13], ['Sales (INR)', 14], ['Slot cost (INR)', 14], ['Other costs (INR)', 14], ['Margin (INR)', 14], ['Not entered yet', 34]]
const sum = cols.reduce((a, c) => a + c[1], 0), widths = fitColumns(cols.map(([label, w]) => ({ label, w: `${(w / sum) * 100}%` })), [['24/07/2026', 'KLNVO2627000028', 'Export', 'MUNDRA', 'SOHAR', '1X20', '', '', '', '', '']], undefined, 768, 'inter', 3)
ok(widths[0] >= measure('24/07/2026', 8.6, 0, false, 'inter') + 9 && widths[1] >= measure('KLNVO2627000028', 8.6, 0, false, 'inter') + 9)

// a wide sheet is set a little smaller instead of breaking dates and numbers
const wide = Array.from({ length: 15 }, (_, i) => ({ label: i ? 'Containers' : 'Booking date', w: `${100 / 15}%` })), wr = [wide.map((_, i) => (i % 2 ? '24/11/2026' : 'RKSF2627000011'))]
const ws = tableScale(wide, wr, undefined, 768, 'inter'); ok(ws < 1 && ws >= 0.68 && columnNeeds(wide, wr, undefined, 'inter', ws).reduce((a, x) => a + x, 0) <= 768)

// customer's month: Indian grouping for rupees, Western for dollars, the closing balance is the sum of the balances
eq(monthFigures({ customer: 'T', month: 'M', currency: 'INR', rows: [{ doc: 'A', date: '2026-12-02', amount: 595677, received: 0, balance: 595677 }, { doc: 'B', date: '2026-12-03', amount: 10, received: 10, balance: 0 }] }).closing, '5,95,677.00')
eq(monthFigures({ customer: 'T', month: 'M', currency: 'USD', rows: [{ doc: 'A', date: '2026-12-02', amount: 1000000, received: 0, balance: 1000000 }] }).closing, '1,000,000.00')

// the papers in the invoice's look: a short one stays on one page, a long table runs on, and long names do not break the drawing
void (async () => {
  const { renderToBuffer } = await import('@react-pdf/renderer'), { createElement: h } = await import('react')
  const { StatementDocument } = await import('../../src/lib/pdf/templates/StatementDocument.tsx'), { GenericDocument } = await import('../../src/lib/pdf/templates/RksDocuments.tsx')
  const f = { reg: 'Helvetica', bold: 'Helvetica-Bold', extra: 'Helvetica-Bold', inter: false }, pages = async (el) => ((await renderToBuffer(el)).toString('latin1').match(/\/Type \/Page\b(?!s)/g) ?? []).length
  const company = { legalName: 'TEST COMPANY PRIVATE LIMITED', addressLine: 'TEST ADDRESS', tel: '', email: '', website: '', gstin: 'TEST', pan: '', cin: '', registeredOffice: 'TEST', bankName: '', bankAccount: '', bankIfsc: '', tagline: '' }
  const row = ['TEST-1', 'TEST CUSTOMER', 'TEST SHIPPER', 'JEBEL ALI → NHAVA SHEVA', "3x20'", '1.00', '1.00', '0.00', '0.00']
  const st = (n) => h(StatementDocument, { f, logo: null, p: { company, agent: 'TEST AGENT', period: 'P', number: '1', status: 'Final', imports: Array.from({ length: n }, () => row), exports: [], importSub: '0', exportSub: '0', charges: '0', opening: '0', payments: [], adjustments: [], closing: '0', reconciled: '', finalisedBy: '', generatedOn: '' } })
  eq(await pages(st(3)), 1); ok((await pages(st(60))) > 2)
  const doc = (n, name) => h(GenericDocument, { f, logo: null, spec: { title: 'JOB ORDER', subtitle: '', company, refs: [['No.', '1']], sections: [{ title: 'Details', rows: [['Consignee', name], ['ETA', '']] }, { title: 'Containers', table: { cols: ['#', 'Container no.'], rows: Array.from({ length: n }, (_, i) => [String(i + 1), 'TEST1234567']) } }] } })
  eq(await pages(doc(3, 'TEST')), 1); eq(await pages(doc(40, 'TEST LONG NAME '.repeat(30))), 2)
})()
