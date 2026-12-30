// Renders the Fedrex documents in the RKS design (21 Dec 2026) with dummy values: Proforma (MSWC, CGST + SGST), Tax Invoice (DRT, IGST),
// Credit Note, Debit Note, Purchase Invoice and Payment Receipt. Dev tool only: the sample data lives here and nowhere in the app.
// Company numbers and bank details are placeholders marked "(sample)": the app prints them from Fedrex Settings.
//
//   npx rolldown scripts/render-fedrex-docs-sample.tsx --format cjs --platform node --file <out>.cjs -e react -e @react-pdf/renderer
//   node <out>.cjs <outdir>
import { readFileSync } from 'node:fs'
import { renderToFile, Font } from '@react-pdf/renderer'
import { createElement } from 'react'
import { writeFileSync } from 'node:fs'
import { rksPdfBlob, paginate } from '../src/lib/pdf/templates/RksDocument'
import { FxLetterDocument } from '../src/lib/pdf/templates/FxLetterDocument'
import { FxPaperDocument } from '../src/lib/pdf/templates/FxPaperDocument'
import { RksReceiptDocument } from '../src/lib/pdf/templates/RksReceiptDocument'
import { fedrexAdvanceDoc, fedrexLedgerDoc, fedrexNoticeDoc, fedrexBillDoc, fedrexCompany, fedrexDrtNoc, fedrexInvoiceDoc, fedrexJobOrderDoc, fedrexNocDoc, fedrexNoteDoc, fedrexReceiptDoc, type FxCont, type FxInvoice, type FxLine } from '../src/lib/cfs/fedrexDoc'

const dir = process.argv[2] ?? '.'
const fontDir = process.cwd().replace(/\\/g, '/') + '/public/fonts/'
Font.register({ family: 'Inter', fonts: [{ src: fontDir + 'Inter-Regular.woff', fontWeight: 400 }, { src: fontDir + 'Inter-Bold.woff', fontWeight: 700 }, { src: fontDir + 'Inter-ExtraBold.woff', fontWeight: 800 }] })
Font.registerHyphenationCallback((w) => [w])
const fonts = { reg: 'Inter', bold: 'Inter', extra: 'Inter', inter: true }
const logo = 'data:image/png;base64,' + readFileSync(process.cwd() + '/public/brand/fedrex.png').toString('base64')

const co = fedrexCompany({ legal_name: 'Fedrex Terminals', email_accounts: 'accounts@fedrexterminals.in', gstin: '27XXXXX0000X1ZX (sample)', pan: 'XXXXX0000X (sample)', bank_name: 'Sample Bank Ltd (sample)', bank_ifsc: 'SMPL0000000 (sample)' }, { bank_account: '0000 0000 0000 (sample)' }, logo)
const mswc = { code: 'MSWC', name: 'MSWC CFS', operator: 'Maharashtra State Warehousing Corporation', address: 'Nhava Sheva' }
const drt = { code: 'DRT', name: 'DRT CFS', operator: 'CONCOR, Dronagiri Rail Terminal', address: 'Navi Mumbai' }

const base: Omit<FxInvoice, 'invoice_no' | 'status' | 'partner_code' | 'gst_mode' | 'subtotal' | 'cgst' | 'sgst' | 'igst' | 'total' | 'round_off'> = {
  invoice_date: '2026-12-21', due_date: '2027-01-05', proforma_no: 'FPI/MSW26-27/0012',
  customer_name: 'SAMPLE CLEARING AGENCY PVT LTD', customer_gstin: '27ABCDE1234F1Z5', customer_address: 'Office 12, Sector 19, Vashi, Navi Mumbai, Maharashtra 400703', customer_state: 'Maharashtra', place_of_supply: 'Maharashtra (27)',
  rcm: 'No', bl_no: 'KLNSHA2611047', cha_name: 'Sample Clearing Agency', consignee_name: 'Sample Industries Pvt Ltd', vessel: 'MAERSK SAMPLE / 612W', line_name: 'Kinetic Line (NVOCC)',
  igm_no: '1221457', igm_date: '2026-12-02', item_no: '41', boe_no: '5409431', boe_date: '2026-11-30', item_desc: 'Auto parts (general cargo)', jo_no: 'FTM-JO-0912', jo_type: 'DPD', remarks: null,
}
const conts: FxCont[] = [
  { container_no: 'TGHU4122030', size: '40HC', cargo: 'GEN', scan_type: 'Scanned', examine: 'Below 25%', weight: 12470, gate_in: '2026-12-04', storage_from: '2026-12-16', storage_to: '2026-12-21', total_days: 18, storage_charges: 5500 },
  { container_no: 'MSKU7088154', size: '40HC', cargo: 'GEN', scan_type: 'NA', examine: 'None', weight: 12541, gate_in: '2026-12-05', storage_from: '2026-12-17', storage_to: '2026-12-21', total_days: 17, storage_charges: 4400 },
]
const L = (description: string, qty: number, rate: number, gst = 18): FxLine => ({ description, sac: '996711', uom: 'NOS', qty, rate, amount: qty * rate, gst_rate: gst })
const lines = [L('IMPORT HANDLING & TRANSPORTATION', 2, 23750), L('CONTAINER WEIGHMENT CHARGES', 2, 1500), L('FUEL & CONGESTION SURCHARGE CHARGES', 2, 1200), L('RISK RECOVERY CHARGES', 2, 900),
  L('CONTAINER SCANNING CHARGES', 1, 3500), L('CONTAINER EXAMINE CHARGES (UP TO 25%)', 1, 4500), L('STORAGE CHARGES (40 ft, per day after free days)', 9, 1100)]
const sums = (ls: FxLine[], mode: 'intra' | 'inter') => {
  const sub = ls.reduce((a, l) => a + l.amount, 0); const tax = ls.reduce((a, l) => a + Math.round(l.amount * (l.gst_rate ?? 18)) / 100, 0)
  const cg = mode === 'intra' ? Math.round(tax * 50) / 100 : 0; const ig = mode === 'inter' ? tax : 0
  const raw = sub + cg * 2 + ig; const total = Math.round(raw)
  return { subtotal: sub, cgst: cg, sgst: cg, igst: ig, total, round_off: Math.round((total - raw) * 100) / 100 }
}
const lineSplit = (ls: FxLine[], mode: 'intra' | 'inter') => ls.map((l) => ({ ...l, cgst: mode === 'intra' ? Math.round(l.amount * (l.gst_rate ?? 18) / 2) / 100 : 0, sgst: mode === 'intra' ? Math.round(l.amount * (l.gst_rate ?? 18) / 2) / 100 : 0, igst: mode === 'inter' ? Math.round(l.amount * (l.gst_rate ?? 18)) / 100 : 0 }))

const proforma: FxInvoice = { ...base, invoice_no: 'FED/MSW26-27/0885', status: 'draft', partner_code: 'MSWC', gst_mode: 'intra', ...sums(lines, 'intra') }
const tax: FxInvoice = { ...base, proforma_no: null, invoice_no: 'FED/DRT26-27/0412', status: 'issued', partner_code: 'DRT', gst_mode: 'inter', customer_gstin: '24ABCDE1234F1Z5', customer_state: 'Gujarat', place_of_supply: 'Gujarat (24)',
  customer_address: 'Plot 7, GIDC, Ankleshwar, Gujarat 393002', irn: 'filled once generated', ...sums(lines, 'inter') }

const docs: [string, ReturnType<typeof fedrexInvoiceDoc>][] = [
  ['1 Fedrex Proforma Invoice (MSWC, CGST+SGST) SAMPLE', fedrexInvoiceDoc(proforma, lineSplit(lines, 'intra'), conts, co, mswc)],
  ['2 Fedrex Tax Invoice (DRT, IGST) SAMPLE', fedrexInvoiceDoc(tax, lineSplit(lines, 'inter'), conts, co, drt)],
]
const cnLines = lineSplit([L('STORAGE CHARGES (rate difference, 3 days)', 3, 1100)], 'intra')
const cnSub = 3300; const cnTax = 594
docs.push(['3 Fedrex Credit Note SAMPLE', fedrexNoteDoc({ kind: 'credit', note_no: 'FED/CN/MSW26-27/0007', note_date: '2026-12-21', status: 'approved', reason: 'Storage billed for 3 days the customer did not use: container delivered on 18 Dec.', party_name: proforma.customer_name, party_gstin: proforma.customer_gstin, party_address: proforma.customer_address, party_state: proforma.customer_state, place_of_supply: proforma.place_of_supply, gst_mode: 'intra', amount: cnSub, cgst: cnTax / 2, sgst: cnTax / 2, igst: 0, total: cnSub + cnTax }, cnLines, { ...proforma, invoice_no: 'FED/MSW26-27/0885' }, co, mswc)])
const dnLines = lineSplit([L('STORAGE CHARGES (extra days after planned delivery)', 4, 1100), L('CONTAINER WEIGHMENT CHARGES (re-weigh)', 1, 1500)], 'intra')
docs.push(['4 Fedrex Debit Note SAMPLE', fedrexNoteDoc({ kind: 'debit', note_no: 'FED/DN/MSW26-27/0003', note_date: '2026-12-21', status: 'approved', reason: 'Container stayed 4 days past the planned delivery date shown on the invoice.', party_name: proforma.customer_name, party_gstin: proforma.customer_gstin, party_address: proforma.customer_address, party_state: proforma.customer_state, place_of_supply: proforma.place_of_supply, gst_mode: 'intra', amount: 5900, cgst: 531, sgst: 531, igst: 0, total: 6962 }, dnLines, { ...proforma }, co, mswc)])
docs.push(['5 Fedrex Purchase Invoice SAMPLE', fedrexBillDoc({ bill_no: 'TRN/2026/1189', bill_date: '2026-12-19', due_date: '2027-01-03', status: 'approved', vendor_name: 'SAMPLE TRANSPORT CO', gst_mode: 'intra', subtotal: 24000, cgst: 2160, sgst: 2160, igst: 0, total: 28320, tds_section: '194C', tds_rate: 2, tds_amount: 480, net_payable: 27840 },
  [{ description: 'Port to CFS transport', sac: '996791', qty: 2, rate: 12000, amount: 24000, gst_rate: 18, container_no: 'TGHU4122030, MSKU7088154' }], { gstin: '27AAAAA1111A1Z1', state: 'Maharashtra', address: 'Uran, Navi Mumbai 400702', bank_name: 'Sample Bank (sample)', bank_account: '1111 2222 3333 (sample)', bank_ifsc: 'SMPL0000001' },
  { jo_no: 'FTM-JO-0912', bl_no: 'KLNSHA2611047', igm_no: '1221457', vessel: 'MAERSK SAMPLE / 612W', consignee_name: 'Sample Industries Pvt Ltd', cha_name: null }, co, mswc)])

// long pages: 60 boxes and 26 charge lines on one invoice
const many: FxCont[] = Array.from({ length: 60 }, (_, i) => ({ ...conts[i % 2], container_no: `TEST${1234500 + i}`, size: i % 3 ? '40HC' : '20GP' }))
const longLines = Array.from({ length: 26 }, (_, i) => L(`${lines[i % lines.length].description} (SAMPLE LINE ${i + 1})`, 1 + (i % 4), 900 + i * 50))
docs.push(['9 Fedrex Tax Invoice LONG (60 boxes, 26 lines) SAMPLE', fedrexInvoiceDoc({ ...tax, ...sums(longLines, 'inter') }, lineSplit(longLines, 'inter'), many, co, drt)])
docs.push(['10 Fedrex Proforma LONG (60 boxes, 7 lines) SAMPLE', fedrexInvoiceDoc(proforma, lineSplit(lines, 'intra'), many, co, mswc)])

void (async () => {
  for (const [name, d] of docs) {
    writeFileSync(`${dir}/${name}.pdf`, Buffer.from(await (await rksPdfBlob(d, fonts)).arrayBuffer()))
    console.log(name, 'pages', paginate(d).length)
  }
  const rc = fedrexReceiptDoc('FRC/MSW26-27/001', '2026-12-21', { ...tax, invoice_no: 'FED/MSW26-27/0885', customer_gstin: proforma.customer_gstin, customer_state: 'Maharashtra', customer_address: proforma.customer_address, total: proforma.total, jo_no: 'FTM-JO-0912' },
    [{ received_on: '2026-12-20', mode: 'NEFT/RTGS', reference: 'UTR SAMPLE000123', amount: proforma.total - 1100, tds_amount: 1100 }], co)
  await renderToFile(createElement(RksReceiptDocument, { d: rc, f: fonts }) as never, `${dir}/6 Fedrex Payment Receipt SAMPLE.pdf`)
  console.log('receipt done')
  const b = (n: number) => Array.from({ length: n }, (_, i) => ({ container_no: `TEST${1234500 + i}`, size: i % 3 ? '40HC' : '20GP', ctype: null, cargo: 'General', seal_no: `SL${100 + i}`, packages: 40 + i, weight: 18000 + i * 10, gross_weight: 18000 + i * 10, delivery_type: null, vehicle_no: 'MH46AB1234', cfs_in_at: '2026-12-10' }))
  const noc = { noc_no: 'NOC/MSW26-27/0001', noc_at: '2026-12-26T09:00:00Z', igm_no: '1221457', item_no: '41', vessel: 'SAMPLE STAR 612W', consignee: 'Sample Industries Pvt Ltd', do_no: 'DO-77', do_date: '2026-12-20', do_validity: '2026-12-31', line: 'Sample Line', cha: 'Sample Clearing Agency', cargo_desc: 'Auto parts', ooc_no: 'OOC-9', ooc_date: '2026-12-21', bl_no: 'EXBL001', boe_no: '5409431', boe_date: '2026-11-30', bl_weight: 36010, bl_packages: 81, remarks: 'Cargo received in full and sound condition', prepared_by: 'Sample Person' }
  const jo = { jo_no: 'FTM-JO-0912', jo_type: 'Enbloc', source: 'EDI', created_at: '2026-12-08', bl_no: 'EXBL001', edi_ref: null, igm_no: '1221457', igm_date: '2026-12-02', item_no: '41', line: 'Sample Line', vessel: 'SAMPLE STAR', voyage: '612W', eta: '2026-12-09', customer_name: 'Sample Line', consignee: 'Sample Industries Pvt Ltd', cha: 'Sample Clearing Agency', port_of_loading: 'Jebel Ali', port_of_discharge: 'BMCT', cargo_desc: 'Auto parts', packages: 81, weight: 36010, delivery_type: 'loaded', delivery: 'full' }
  await renderToFile(createElement(FxPaperDocument, { d: fedrexNocDoc(noc, b(2), { jo_no: jo.jo_no, jo_type: 'Enbloc' }, co, mswc), f: fonts }) as never, `${dir}/7 Fedrex NOC SAMPLE.pdf`)
  await renderToFile(createElement(FxPaperDocument, { d: fedrexJobOrderDoc(jo, b(45), co, mswc, 'Sample Person'), f: fonts }) as never, `${dir}/8 Fedrex Job Order SAMPLE.pdf`)
  for (const [name, n, type] of [['9 Fedrex NOC to DRT SAMPLE', 3, 'DPD'], ['9b Fedrex NOC to DRT long SAMPLE', 60, 'Non-DPD']] as const)
    await renderToFile(createElement(FxLetterDocument, { d: fedrexDrtNoc({ ...noc, noc_no: 'NOC/DRT26-27/0001', valid_to: '2026-12-28' }, b(n).map((r, i) => (n > 3 && i === 4 ? { ...r, cargo: 'HAZ' } : r)), { jo_type: type, destuff: false }, co), f: fonts }) as never, `${dir}/${name}.pdf`)
  const paper = async (name: string, d: Parameters<typeof FxPaperDocument>[0]['d']) => renderToFile(createElement(FxPaperDocument, { d, f: fonts }) as never, `${dir}/${name}.pdf`)
  await paper('11 Fedrex Notice 30 days SAMPLE', fedrexNoticeDoc({ stage: 30, date: '2026-12-26', to: { label: 'To the importer', name: 'Sample Industries Pvt Ltd', lines: ['Plot 14, Sector 11, Navi Mumbai 400614'] }, by: 'Sample Person' }, jo, b(3).map((r) => ({ ...r, cfs_in_date: '2026-11-25', day: 32 })), co, mswc))
  await paper('11b Fedrex Notice 90 days SAMPLE', fedrexNoticeDoc({ stage: 90, date: '2026-12-26', to: { label: 'To the shipping line', name: 'Sample Line', lines: [] }, by: 'Sample Person' }, jo, b(1).map((r) => ({ ...r, cfs_in_date: '2026-09-25', day: 93 })), co, mswc))
  const adv = { id: 'a', adv_no: 'ADV/26-27/0001', kind: 'deposit' as const, of_id: null, customer_id: 'c', customer_name: 'SAMPLE CLEARING AGENCY PVT LTD', received_on: '2026-12-26', mode: 'NEFT/RTGS', reference: 'UTR SAMPLE000123', amount: 150000, bank_txn_id: null, advice_path: null, note: 'For January arrivals', voided_at: null, void_reason: null, created_by_name: 'Sample Person' }
  const cu = { gstin: '27ABCDE1234F1Z5', address: 'Office 12, Sector 19, Vashi, Navi Mumbai, Maharashtra 400703' }
  await paper('12 Fedrex Deposit receipt SAMPLE', fedrexAdvanceDoc(adv, null, cu, co)); await paper('12b Fedrex Refund voucher SAMPLE', fedrexAdvanceDoc({ ...adv, adv_no: 'REF/26-27/0001', kind: 'refund', amount: 50000 }, 'ADV/26-27/0001', cu, co))
  await paper('13 Fedrex Statement of account SAMPLE', fedrexLedgerDoc({ name: 'SAMPLE CLEARING AGENCY PVT LTD', gstin: cu.gstin, from: '2026-04-01', to: '2026-12-26', opening: '0.00', rows: Array.from({ length: 34 }, (_, i) => [`${String(1 + (i % 28)).padStart(2, '0')}/12/2026`, i % 2 ? 'Receipt' : 'Tax invoice', i % 2 ? `UTR SAMPLE${100 + i}` : `FED/MSW26-27/08${10 + i}`, i % 2 ? 'NEFT/RTGS' : 'FTM-JO-0912', i % 2 ? '' : '35,400.00', i % 2 ? '35,400.00' : '', i % 2 ? '0.00' : '35,400.00 Dr']), debit: '6,01,800.00', credit: '6,01,800.00', closing: '0.00', meaning: 'Nothing is owed on either side.' }, co))
})()
