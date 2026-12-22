// 22 Dec (Siddharth: "refining the BL checker to perfection, so that it runs itself without any manual adjustment"): the false alarms
// seen on real BLs (RKSF2627000010, 0012, 0017) no longer need a person; real differences still show.
// Run: node tests/booking/bl-self-run.test.mjs
import { linesFromItems, parseBl, spaceHeadings } from '../../src/lib/blParse.ts'
import { sameVoyage } from '../../src/lib/blCompare.ts'
import { RKS_DETAILS } from '../../src/lib/blOwnDetails.ts'
import { planBlSync } from '../../src/lib/blSyncPlan.ts'

let bad = 0
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', m, '=>', JSON.stringify(a), 'expected', JSON.stringify(b)); bad++ } }
const it = (x, y, s) => ({ str: s, transform: [1, 0, 0, 1, x, y], width: s.length * 5 })

// voyage OCR slips match; another voyage does not
eq(sameVoyage('I1S645R', 'IS645R'), true, 'I1S645R is IS645R (OCR)')
eq(sameVoyage('1S645R', 'IS645R'), true, '1S645R is IS645R')
eq(sameVoyage('IS64SR', 'IS645R'), true, 'IS64SR is IS645R')
eq(sameVoyage('IS647E', 'IS645R'), false, 'IS647E is another voyage')
eq(sameVoyage('IS645R', 'IS646R'), false, 'one digit apart is another voyage')
eq(sameVoyage('DO646R', 'DO646R'), true, 'same voyage')

eq(spaceHeadings('Place ofDelivery'), 'Place of Delivery', 'of run into Delivery')
eq(spaceHeadings('PORT OFDISCHARGE'), 'PORT OF DISCHARGE', 'of run into DISCHARGE')
eq(spaceHeadings('Officer'), 'Officer', 'ordinary words untouched')


// 0010 scanned HBL: "Vessel  Port Of Discharge  Place ofDelivery" over "MSC AURORA I1S645R  NHAVA SHEVA  ICD TUMB", and a charges
// table further down with "Destination Terminal Handling/LCL Service Charge"
const r10 = parseBl(linesFromItems([
  it(40, 800, 'Vessel'), it(200, 800, 'Port Of Discharge'), it(360, 800, 'Place ofDelivery'),
  it(40, 788, 'MSC AURORA I1S645R'), it(200, 788, 'NHAVA SHEVA'), it(360, 788, 'ICD TUMB'),
  it(40, 600, 'Destination Terminal Handling/LCL Service Charge'),
], 0)).read
eq([r10.pod, r10.fpod], ['NHAVA SHEVA', 'ICD TUMB'], '0010: ports read from the boxes, not the headings or charges')
eq(sameVoyage(r10.voyage, 'IS645R'), true, '0010: voyage agrees with the MBL')

// a charge line under DESTINATION is never a port
const rc = parseBl(linesFromItems([it(40, 800, 'DESTINATION Terminal Handling/LCL Service Charge')], 0)).read
eq(rc.fpod ?? null, null, 'charge line is not an FPOD')

// 0012: "For delivery of goods please apply to:" printed empty, terms ("DEFINITIONS ...") below it
const r12 = parseBl(linesFromItems([
  it(40, 800, 'SHIPPER'), it(40, 788, 'NSPC MERMER'),
  it(40, 700, 'For delivery of goods please apply to:'), it(300, 700, 'Charges:'),
  it(40, 680, 'DEFINITIONS  when it takes the Goods into its charge'),
], 0)).read
eq(r12.delivery_agent ?? null, null, '0012: terms text is not the delivery agent')
const mblOk = { containers: [], consignee_block: 'RKS GLOBAL LOGISTICS PVT LTD\nCRESCENT BUSINESS SQUARE, 1009, 10TH FLOOR, KHERANI ROAD, SAKI NAKA, ANDHERI EAST MUMBAI 400072\nMOB: 8655944515 pricing@rks-global.com GST: 27AAOCR7670N1ZE PAN: AAOCR7670N', _text: 'x', _method: 'text' }
const p12 = planBlSync({ ...r12, _text: 'NSPC MERMER For delivery of goods please apply to: DEFINITIONS', _method: 'text' }, mblOk, { bookingType: 'Import', containers: [] }, {}, RKS_DETAILS)
const agent12 = p12.issues.filter((i) => i.area === 'HBL delivery agent').map((i) => i.text)
eq(agent12, ['RKS Global Logistics Pvt Ltd is not printed on this BL (the box is empty)'], '0012: one clear line, not six')

// 0017: consignee "TO ORDER OF HDFC BANK LTD." with NITCO as notify party
const hbl17 = { containers: [], consignee: 'TO ORDER OF HDFC BANK LTD.', consignee_block: 'TO ORDER OF HDFC BANK LTD.', notify_party: 'NITCO LTD', notify_block: 'NITCO LTD\nSILVASSA', _text: 'x', _method: 'text' }
const p17 = planBlSync(hbl17, mblOk, { bookingType: 'Export', consignee: 'NITCO LTD', notifyParty: 'NITCO LTD', containers: [] }, {}, RKS_DETAILS)
eq(p17.issues.filter((i) => i.area === 'HBL consignee').length, 0, '0017: to order of a bank with the consignee notified passes')
const p17b = planBlSync({ ...hbl17, notify_party: 'SOMEONE ELSE', notify_block: 'SOMEONE ELSE' }, mblOk, { bookingType: 'Export', consignee: 'NITCO LTD', containers: [] }, {}, RKS_DETAILS)
eq(p17b.issues.filter((i) => i.area === 'HBL consignee').length, 1, '0017: to order of a bank with someone else notified still shows')

if (bad) { console.error(`${bad} failed`); process.exit(1) }
console.log('bl-self-run ok')
