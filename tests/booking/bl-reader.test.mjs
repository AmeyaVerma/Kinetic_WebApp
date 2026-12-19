// Final decisions (15 Dec): the BL reader reads every field and compares HBL, MBL, booking and rules. Run: node tests/booking/bl-reader.test.mjs
import { linesFromItems, parseBl, blDate, iso6346Ok, sobFromText } from '../../src/lib/blParse.ts'
import { pickBl } from '../../src/lib/blPick.ts'
import { compareWithBooking, compareHblMbl, containerAgreement, checkRules, DEFAULT_RULES, samePort } from '../../src/lib/blCompare.ts'

let bad = 0
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', m, '=>', JSON.stringify(a), 'expected', JSON.stringify(b)); bad++ } }

// a page laid out like a BL: label cells with the value below, two columns (x 40 and x 320)
const it = (x, y, s) => ({ str: s, transform: [1, 0, 0, 1, x, y], width: s.length * 5 })
const page = (extra = []) => linesFromItems([
  it(40, 800, 'SHIPPER'), it(320, 800, 'B/L NO: RKSHBL2612001'),
  it(40, 788, 'ACME EXPORTS PVT LTD'), it(320, 788, 'DATE OF ISSUE: 05-Mar-2026'),
  it(40, 760, 'CONSIGNEE'), it(320, 760, 'FOR DELIVERY OF GOODS PLEASE APPLY TO'),
  it(40, 748, 'BRIGHT IMPORTS LLP'), it(320, 748, 'RKS GLOBAL LOGISTICS PVT LTD'),
  it(40, 720, 'NOTIFY PARTY'),
  it(40, 708, 'SAME AS CONSIGNEE'),
  it(40, 680, 'OCEAN VESSEL'), it(200, 680, 'VOYAGE NO'), it(320, 680, 'PORT OF LOADING'), it(460, 680, 'PORT OF DISCHARGE'),
  it(40, 668, 'MSC ANNA'), it(200, 668, '412W'), it(320, 668, 'JEBEL ALI, UAE'), it(460, 668, 'NHAVA SHEVA, INDIA'),
  it(40, 640, 'PLACE OF DELIVERY'), it(320, 640, 'NUMBER OF ORIGINAL B/LS'),
  it(40, 628, 'ICD TUGHLAKABAD'), it(320, 628, 'THREE (3)'),
  it(40, 600, 'MSCU1234566 SEAL: ML778899 40HC 600 CARTONS 12,500.00 KGS NET 11,800 KGS'),
  it(40, 588, 'TGHU3970206 / PSA45538 20GP 400 CARTONS 8,000 KGS'),
  it(40, 560, 'TOTAL 1000 PACKAGES  GROSS WEIGHT 20,500.00 KGS'),
  it(40, 540, 'FREIGHT COLLECT'),
  ...extra,
], 1)

const { read } = parseBl(page())
eq(read.bl_no, 'RKSHBL2612001', 'bl no')
eq(read.bl_date, '2026-03-05', 'bl date')
eq(read.shipper, 'ACME EXPORTS PVT LTD', 'shipper')
eq(read.consignee, 'BRIGHT IMPORTS LLP', 'consignee')
eq(read.notify_party, 'SAME AS CONSIGNEE', 'notify')
eq(read.delivery_agent, 'RKS GLOBAL LOGISTICS PVT LTD', 'delivery agent')
eq(read.vessel, 'MSC ANNA', 'vessel')
eq(read.voyage, '412W', 'voyage')
eq(read.pol, 'JEBEL ALI, UAE', 'pol')
eq(read.pod, 'NHAVA SHEVA, INDIA', 'pod')
eq(read.fpod, 'ICD TUGHLAKABAD', 'fpod')
eq(read.originals, '3', 'originals')
eq(read.freight_terms, 'Collect', 'freight terms')
eq(read.packages, '1000', 'packages')
eq(read.gross_weight_kg, '20500', 'gross')
eq(read.containers.map((c) => c.no), ['MSCU1234566', 'TGHU3970206'], 'containers')
eq(read.containers[0].seal, 'ML778899', 'seal 1')
eq(read.containers[1].seal, 'PSA45538', 'seal 2')
eq(read.containers[0].type, '40HC', 'type 1')
eq(read.containers[0].packages, '600', 'pk 1')
eq(read.containers[0].gross_kg, '12500', 'gross 1')
eq(read.containers[0].net_kg, '11800', 'net 1')
eq(read.containers[1].gross_kg, '8000', 'gross 2')

// OCR mistakes in a container number are fixed only when the check digit then passes
const ocr = parseBl(linesFromItems([it(40, 600, 'MSCUI234S66 SEAL ML1'), it(40, 580, 'ABCU1234560')], 1)).read
eq(ocr.containers.map((c) => [c.no, c.valid]), [['MSCU1234566', true], ['ABCU1234560', iso6346Ok('ABCU1234560')]], 'ocr fix')

eq(blDate('MAR 5, 2026'), '2026-03-05', 'date words'); eq(blDate('05/03/2026'), '2026-03-05', 'date day first'); eq(blDate('nothing'), null, 'no date')
eq(samePort('Nhava Sheva (INNSA)', 'NHAVA SHEVA, INDIA'), true, 'port near')
eq(samePort('QINGDAO, CHINA', 'SHANGHAI, CHINA'), false, 'different ports')

// against the booking
const booking = {
  hblNo: 'RKSHBL2612001', mblNo: 'MEDU999', shipper: 'Acme Exports Private Limited', consignee: 'Bright Imports LLP', notifyParty: 'Same as consignee',
  vessel: 'MSC Anna', voyage: '412 W', pol: 'Jebel Ali (AEJEA)', pod: 'Nhava Sheva (INNSA)', fpod: 'ICD Tughlakabad', packages: '1000', grossKg: '20500',
  bookingType: 'Import', freightTerms: { HBL: 'Collect' },
  containers: [{ no: 'MSCU1234566', seal: 'ML778899', packages: '600', gross_kg: 12500 }, { no: 'TGHU3970206', seal: 'OTHER1', packages: '400', gross_kg: 8000 }],
}
const rows = compareWithBooking('HBL', read, booking)
const st = Object.fromEntries(rows.map((r) => [r.key, r.status]))
eq(st.bl_no, 'match', 'bl no match'); eq(st.shipper, 'match', 'shipper match'); eq(st.voyage, 'match', 'voyage match'); eq(st.pol, 'match', 'pol')
eq(st.packages, 'match', 'packages'); eq(st.gross_weight_kg, 'match', 'gross'); eq(st.containers, 'match', 'containers')
eq(st['seal:TGHU3970206'], 'differs', 'seal differs'); eq(st.net_weight_kg, 'could not read', 'net not on BL')

// HBL against MBL: the second container's seal differs on the MBL, so only the first agrees
const mbl = parseBl(page()).read
mbl.containers[1].seal = 'ZZ0001'
// 19 Dec: a seal printed anywhere on the other BL counts as the same, so the MBL must really print another seal
mbl._text = mbl._text.replace('PSA45538', 'ZZ0001')
const ag = containerAgreement(read, mbl)
eq(ag.map((a) => [a.no, a.diffs.length]), [['MSCU1234566', 0], ['TGHU3970206', 1]], 'agreement')
eq(compareHblMbl(read, mbl).find((r) => r.key === 'c:TGHU3970206')?.status, 'differs', 'hbl mbl container row')

// rules: RKS is the delivery agent on the import HBL; seals fail on the second container; HBL and MBL disagree
const res = checkRules(DEFAULT_RULES, { HBL: read, MBL: mbl }, booking)
const by = (kind, slot) => res.find((r) => r.rule.kind === kind && r.slot === slot)?.status
eq(res.find((r) => r.rule.field === 'delivery_agent')?.status, 'passes', 'rks delivery agent')
eq(res.some((r) => r.rule.field === 'origin_agent'), false, 'export rule skipped on import')
eq(by('seals_match', 'HBL'), 'fails', 'seal rule')
eq(by('hbl_mbl_agree', 'HBL and MBL'), 'fails', 'hbl mbl rule')
eq(by('containers_match', 'MBL'), 'passes', 'containers rule')

// 19 Dec: SOB dates as printed on live BLs (same line, heading with the date below, a typo year, a blank label)
eq(sobFromText('SHIPPED ON BOARD 18.09.2026'), '2026-09-18', 'SOB on the same line')
eq(sobFromText('PLACE AND DATE OF ISSUE  SHIPPED ON BOARD DATE\nNHAVA SHEVA 20.09.2026   18.09.2026'), '2026-09-18', 'SOB heading, earliest date below')
eq(sobFromText('SHIPPED ON BOARD 11.10.22026\nDATE OF ISSUE 12.10.2026'), null, 'a typo year is not read as a date')
eq(sobFromText('Shipped on board:'), null, 'a blank SOB label gives no date')
// which files are read: final over draft, the SI when there is no MBL
const fl = (slot, version = 1, status = 'Uploaded') => ({ id: `${slot}${version}`, slot, version, status })
const p1 = pickBl([fl('HBL_DRAFT'), fl('HBL_DRAFT', 2), fl('MBL_DRAFT')])
eq([p1.HBL.id, p1.MBL.id, p1.against, p1.finals], ['HBL_DRAFT2', 'MBL_DRAFT1', 'MBL', { HBL: false, MBL: false }], 'drafts are picked when no final is in')
const p2 = pickBl([fl('HBL_DRAFT'), fl('HBL'), fl('MBL_DRAFT'), fl('MBL'), fl('SI')])
eq([p2.HBL.id, p2.MBL.id, p2.against, p2.finals], ['HBL1', 'MBL1', 'MBL', { HBL: true, MBL: true }], 'finals win over drafts and the SI')
const p3 = pickBl([fl('HBL'), fl('SI'), fl('MBL', 1, 'Superseded')])
eq([p3.MBL.id, p3.against, p3.finals], ['SI1', 'SI', { HBL: true, MBL: false }], 'the SI stands in when there is no MBL')

if (bad) process.exit(1)
console.log('bl-reader ok')
