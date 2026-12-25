// 19 Dec (Ameya): the server's automatic BL check (supabase/functions/bl-auto-check) on PDFs made here: the server reader reads a digital
// PDF's text like the app, a scan is left for OCR in a browser, and one booking's decision (fill, containers on both, discrepancies).
// Run: node tests/booking/bl-auto-server.test.mjs
import pdflib from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { parseBl } from '../../supabase/functions/_shared/bl/blParse.ts'
import { isScan, pdfLines, textInBox } from '../../supabase/functions/bl-auto-check/reader.ts'
import { decide, needsOurOcr } from '../../supabase/functions/bl-auto-check/work.ts'

const { PDFDocument, StandardFonts } = pdflib
let bad = 0
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', m, '=>', JSON.stringify(a), 'expected', JSON.stringify(b)); bad++ } }
async function pdf(rows) {
  const doc = await PDFDocument.create(); const page = doc.addPage([595, 842]); const font = await doc.embedFont(StandardFonts.Helvetica)
  for (const [x, y, s] of rows) page.drawText(s, { x, y, size: 8, font })
  return getDocument({ data: new Uint8Array(await doc.save()), useSystemFonts: false, disableFontFace: true }).promise
}
const party = (sh, co) => [[40, 800, 'SHIPPER'], [40, 788, sh], [40, 760, 'CONSIGNEE'], [40, 748, co], [40, 720, 'NOTIFY PARTY'], [40, 708, 'SAME AS CONSIGNEE']]
const hDoc = await pdf([...party('ACME EXPORTS PVT LTD', 'BRIGHT IMPORTS LLP'), [320, 800, 'B/L NO: RKSHBL7'],
  [40, 640, 'OCEAN VESSEL'], [200, 640, 'VOYAGE NO'], [320, 640, 'PORT OF LOADING'], [460, 640, 'PORT OF DISCHARGE'],
  [40, 628, 'MSC ANNA'], [200, 628, '412W'], [320, 628, 'NHAVA SHEVA, INDIA'], [460, 628, 'JEBEL ALI, UAE'],
  [40, 600, 'MSCU1234566 SEAL: ML778899 40HC 600 CARTONS 12,500.00 KGS'], [40, 560, 'TOTAL 600 PACKAGES  GROSS WEIGHT 12,500.00 KGS'], [40, 400, 'REMARK: EMPTY TGHU3970206 RETURNED']])
const sDoc = await pdf([...party('Acme Exports Private Limited', 'Bright Imports LLP'), [320, 800, 'SHIPPING INSTRUCTION'],
  [40, 600, 'MSCU1234566 SEAL: ML778899 40HC 600 CARTONS 12500 KGS'], [40, 560, 'TOTAL 600 PACKAGES  GROSS WEIGHT 12500 KGS'], [40, 400, 'ALSO TGHU3970206']])

const hl = await pdfLines(hDoc); const sl = await pdfLines(sDoc)
eq(isScan(hl), false, 'a digital PDF is read on the server')
eq(isScan(await pdfLines(await pdf([[40, 800, 'X']]))), true, 'a PDF with no text is left for OCR in a browser')
const h = parseBl(hl, {}, { blNo: null }).read; const s = parseBl(sl).read
eq([h.bl_no, h.shipper, h.vessel, h.voyage, h.pol, h.pod], ['RKSHBL7', 'ACME EXPORTS PVT LTD', 'MSC ANNA', '412W', 'NHAVA SHEVA, INDIA', 'JEBEL ALI, UAE'], 'HBL fields read from the PDF text')
eq(needsOurOcr(h, 'HBL', 'Import'), true, 'an import HBL whose text lacks our details is left to the browser (OCR)')
eq(needsOurOcr(h, 'HBL', 'Export'), false, 'an export HBL is not')
eq(needsOurOcr(s, 'SI', 'Import'), false, 'an SI never is')
eq((await textInBox(hDoc, 1, { x0: 0.05, y0: 0.03, x1: 0.4, y1: 0.08 })).includes('SHIPPER'), true, 'text inside a box a person showed')

const ship = { id: 'b1', tenant_id: 't', ref: 'RKSF9', booking_type: 'Export', shipper: 'Acme Exports Pvt Ltd', consignee: 'Bright Imports LLP', notify_party: 'Same as consignee', hbl_no: null, vessel_name: 'MSC ANNA', number_of_containers: '2' }
const d = decide(h, s, 'SI', ship, [])
eq(d.status, 'synced', 'HBL and SI agree: filled')
eq(d.patch.vessel_name, undefined, 'a field the booking has is never overwritten')
eq([d.patch.hbl_no, d.patch.gross_weight_kg, d.patch.mbl_no], ['RKSHBL7', 12500, undefined], 'HBL number and weight filled, no MBL field from an SI')
eq(d.ops.map((o) => [o.kind, o.no]), [['insert', 'MSCU1234566'], ['insert', 'TGHU3970206']], 'both containers printed on the HBL and the SI are added, one found only in a remark')
eq(d.ops[0].fill, { container_no: 'MSCU1234566', seal_no: 'ML778899', packages: '600', gross_weight_kg: 12500, size_type: '40HC' }, 'details both agree on')

const d2 = decide(h, s, 'SI', { ...ship, consignee: 'Zenith Traders' }, [{ id: 'r1', container_no: null, size_type: '40HC', seal_no: null, packages: null, net_weight_kg: null, gross_weight_kg: null }])
eq(d2.status, 'containers added', 'a discrepancy: no booking field filled, containers still added')
eq(Object.keys(d2.patch), [], 'nothing filled on the booking')
eq(d2.ops[0], { kind: 'update', id: 'r1', no: 'MSCU1234566', patch: { container_no: 'MSCU1234566', seal_no: 'ML778899', packages: '600', gross_weight_kg: 12500 } }, 'the blank 40HC row takes the 40HC container')
eq(d2.detail.some((x) => /HBL consignee/.test(x)), true, 'the discrepancy is reported')
eq(decide({ ...h, _scanned: true }, s, 'SI', ship, []).status, 'not confirmed', 'a scan is left for the browser')

if (bad) { console.error(`${bad} failed`); process.exit(1) }
console.log('bl-auto-server ok')
