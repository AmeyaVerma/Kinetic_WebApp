// Doc Drop: what a dropped file is, which numbers count, and when it asks. node tests/documents/drop.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
const load = async (f, map = {}) => { let js = ts.transpileModule(readFileSync(new URL(`../../src/lib/${f}`, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText; for (const [a, b] of Object.entries(map)) js = js.replaceAll(`'${a}'`, JSON.stringify(b)); return 'data:text/javascript,' + encodeURIComponent(js) }
const m = await import(await load('dropSort.ts', { './dropText': await load('dropText.ts') }))
const page = (rows) => rows.map((r, i) => { const cells = (Array.isArray(r) ? r : [r]).map((c, k) => (typeof c === 'string' ? { x: 30 + k * 250, text: c } : c)); return { y: 800 - i * 14 - 10000, cells, text: cells.map((c) => c.text).join('  ') } })
const type = (name, rows = [], o) => m.sortType(name, page(rows), o).sure

// 1. by the file's name
for (const [n, want] of [['HBL RKSF2627.pdf', 'HBL'], ['MBL_MAEU123456789.pdf', 'MBL'], ['VGM-slip.pdf', 'VGM'], ['Shipping Bill 1234567.pdf', 'SHIPPING_BILL'], ['msds acid.pdf', 'MSDS'], ['HBL draft.pdf', 'HBL_DRAFT'], ['SI.xlsx', 'SI'], ['COO.pdf', 'COO'],
  ['scan0001.pdf', null], ['document.pdf', null], ['Possible.pdf', null], ['Payment advice.pdf', 'PAYMENT_PROOF'], ['TDS certificate.pdf', 'TDS_LETTER']]) assert.equal(type(n), want, n)
// 2. by its text
assert.equal(type('scan.pdf', ['DELIVERY ORDER', 'To the terminal']), 'DO')
assert.equal(type('scan.pdf', ['MAERSK LINE', 'BILL OF LADING FOR OCEAN TRANSPORT'], { blNo: 'MAEU123456789' }), 'MBL')
assert.equal(type('scan.pdf', ['KINETIC LINE PRIVATE LIMITED', 'BILL OF LADING']), 'HBL')
assert.equal(type('scan.pdf', ['MAERSK LINE', 'BILL OF LADING', 'DRAFT']), 'MBL_DRAFT')
assert.equal(type('scan.pdf', ['BILL OF LADING']), null, 'nobody says which one: asked')
assert.equal(type('scan.pdf', ['MSC MEDITERRANEAN SHIPPING COMPANY', 'BILL OF LADING', 'SHIPPER', 'KINETIC LINE PRIVATE LIMITED']), 'MBL', 'we are the shipper on it, not the issuer')
// the booking's own numbers settle House against Master
assert.equal(type('bl.pdf', ['BILL OF LADING'], { blNo: 'ABCD1234567', mbl: ['ABCD-1234567'], hbl: [null] }), 'MBL')
assert.equal(type('bl.pdf', ['BILL OF LADING'], { blNo: 'ABCD1234567', mbl: ['X'], hbl: ['ABCD1234567'] }), 'HBL')
// 3. the name against the text: asked
assert.equal(type('VGM.pdf', ['CERTIFICATE OF ORIGIN']), null)
assert.deepEqual(new Set(m.sortType('VGM.pdf', page(['CERTIFICATE OF ORIGIN'])).guesses.map((g) => g.type)), new Set(['VGM', 'COO']))
// 4. invoices
const bill = ['CMA CGM AGENCIES INDIA', 'TAX INVOICE', 'GSTIN 27AAAAA0000A1Z5', 'To: RKS GLOBAL LOGISTICS', '', '', '', '', 'Terminal Handling', 'B/L FEE']
assert.equal(type('x.pdf', bill), 'LINE_LOCAL_INV'); assert.equal(type('x.pdf', [...bill, 'Ocean Freight']), 'LINE_FREIGHT_INV')
assert.equal(type('x.pdf', ['ABC TRANSPORT', 'TAX INVOICE', 'GSTIN 27AAAAA0000A1Z5', 'Billed to', 'KINETIC LINE PVT LTD', 'Haulage']), 'PURCHASE')
assert.equal(type('x.pdf', ['EXPORTER LTD', 'COMMERCIAL INVOICE', 'FOB NHAVA SHEVA']), 'CI_PL')
assert.equal(type('x.pdf', ['RKS GLOBAL LOGISTICS', 'TAX INVOICE', 'GSTIN 27AAAAA0000A1Z5', '', '', '', '', '', 'OCEAN FREIGHT']), 'CUST_FREIGHT_INV')

// 5. only labelled numbers count
const nos = (name, rows) => m.dropNumbers(name, page(rows)).map((n) => `${n.kind}:${n.no}`)
assert.deepEqual(nos('a.pdf', ['B/L No.: MEDU1234567', 'Phone 02212345678', 'Date 26/12/2026']), ['bl:MEDU1234567'])
assert.deepEqual(nos('a.pdf', [['Shipper', 'Booking No.'], ['ABC LTD', '234567890']]), ['booking:234567890'], 'the value under its label')
assert.deepEqual(nos('a.pdf', ['Our ref KLNVO2627000123 for you']), ['ref:KLNVO2627000123'])
assert.deepEqual(nos('a.pdf', ['MSCU 1234567', 'MSKU 9070323']), ['container:MSKU9070323'], 'a container only with its right check digit')
assert.deepEqual(nos('HBL RKSF2627000001.pdf', []), ['name:RKSF2627000001'])
assert.deepEqual(nos('scan_20261226.pdf', []), [], 'a date in a name is not a number')
// where it stands on the page is kept
const at = m.dropNumbers('a.pdf', page(['B/L No.: MEDU1234567']))[0].at; assert.equal(at.page, 1); assert.equal(at.y, 800); assert.ok(at.x > 60)

// 6. which booking
const hit = (no, how, ref, o = {}) => ({ no, how, kind: 'ff', id: ref, ref, customer: 'C', route: '', direction: 'Import', mbl_no: null, hbl_no: null, live: true, ...o })
const N = (no, kind) => ({ no, kind })
const w = (n, h, t = null) => m.sortBooking(n, h, t)
assert.equal(w([N('MEDU1234567', 'bl')], [hit('MEDU1234567', 'mbl', 'A')], 'MBL').sure[0].ref, 'A')
assert.equal(w([N('MEDU1234567', 'booking')], [hit('MEDU1234567', 'hbl', 'A')]).sure.length, 0, 'a booking number that is only an HBL elsewhere does not count')
let r = w([N('AAAA11111', 'bl'), N('BBBB22222', 'bl')], [hit('AAAA11111', 'mbl', 'A'), hit('BBBB22222', 'hbl', 'B')], 'MBL'); assert.equal(r.maybe.length, 2); assert.match(r.ask, /more than one booking/)
r = w([N('AAAA11111', 'bl'), N('BBBB22222', 'bl')], [hit('AAAA11111', 'mbl', 'A')], 'MBL'); assert.equal(r.sure.length, 0); assert.match(r.ask, /Two BL numbers/)
r = w([N('KLNVO2627000123', 'ref'), N('BBBB22222', 'bl')], [hit('KLNVO2627000123', 'ref', 'A', { mbl_no: 'CCCC33333' })], 'MBL'); assert.match(r.ask, /has MBL CCCC33333/)
r = w([N('MSKU9070323', 'container')], [hit('MSKU9070323', 'container', 'A')]); assert.equal(r.sure.length, 0); assert.match(r.ask, /Only container numbers/)
r = w([N('ZZZZ99999', 'bl')], []); assert.equal(r.ask, null); assert.equal(r.maybe.length, 0)
assert.equal(m.wrongSide('DO', 'Export'), true); assert.equal(m.wrongSide('DO', 'Import'), false); assert.equal(m.wrongSide('MBL', 'Export'), false)
console.log('drop: what a file is, which numbers count and when it asks')
