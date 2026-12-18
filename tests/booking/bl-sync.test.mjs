// 18 Dec (Siddharth): RKS details on the MBL consignee / HBL delivery agent, HBL vs MBL vs booking, fill only when clean.
// Run: node tests/booking/bl-sync.test.mjs
import { linesFromItems, parseBl, junk, weightNum } from '../../src/lib/blParse.ts'
import { containerAgreement, sameCType, compareHblMbl, agreedWeight } from '../../src/lib/blCompare.ts'
import { ownDetailIssues, RKS_DETAILS } from '../../src/lib/blOwnDetails.ts'
import { planBlSync } from '../../src/lib/blSyncPlan.ts'

let bad = 0
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', m, '=>', JSON.stringify(a), 'expected', JSON.stringify(b)); bad++ } }

const RKS = 'RKS GLOBAL LOGISTICS PVT LTD\nCRESCENT BUSINESS SQUARE, 1009, 10TH FLOOR,\nKHERANI ROAD, SAKI NAKA, ANDHERI EAST,\nMUMBAI, MH, INDIA 400072\nMOB: 8655944515 MAIL: pricing@rks-global.com\nGST: 27AAOCR7670N1ZE PAN: AAOCR7670N'
eq(ownDetailIssues(RKS, RKS_DETAILS), [], 'full RKS block passes')
const noGst = ownDetailIssues(RKS.replace(/GST: 27AAOCR7670N1ZE /, ''), RKS_DETAILS)
eq(noGst.map((i) => [i.part, i.problem]), [['GST', 'missing']], 'missing GST flagged')
const wrongMail = ownDetailIssues(RKS.replace('pricing@rks-global.com', 'ceo@rks-global.com'), RKS_DETAILS)
eq(wrongMail.map((i) => i.problem), ['wrong'], 'wrong mail flagged')
eq(ownDetailIssues('BRIGHT IMPORTS LLP\nDELHI', RKS_DETAILS).some((i) => i.part === 'Name'), true, 'other company flagged')

eq(junk('(see Clause 8 & 9)'), true, 'clause text is junk')
eq(junk('AGENT:'), true, 'bare label is junk')
eq(junk('MSC ANNA'), false, 'vessel is not junk')

const it = (x, y, s) => ({ str: s, transform: [1, 0, 0, 1, x, y], width: s.length * 5 })
const bl = (no, seal2, agentLines) => parseBl(linesFromItems([
  it(40, 800, 'SHIPPER'), it(320, 800, `B/L NO: ${no}`),
  it(40, 788, 'ACME EXPORTS PVT LTD'),
  it(40, 760, 'CONSIGNEE'), it(320, 760, 'FOR DELIVERY OF GOODS PLEASE APPLY TO'),
  ...agentLines.map((s, i) => it(40, 748 - i * 10, s)),
  ...RKS.split('\n').map((s, i) => it(320, 748 - i * 10, s)),
  it(40, 680, 'NOTIFY PARTY'), it(40, 668, 'SAME AS CONSIGNEE'),
  it(40, 640, 'OCEAN VESSEL'), it(200, 640, 'VOYAGE NO'), it(320, 640, 'PORT OF LOADING'), it(460, 640, 'PORT OF DISCHARGE'),
  it(40, 628, 'MSC ANNA'), it(200, 628, '412W'), it(320, 628, 'JEBEL ALI, UAE'), it(460, 628, 'NHAVA SHEVA, INDIA'),
  it(40, 600, 'MSCU1234566 SEAL: ML778899 40HC 600 CARTONS 12,500.00 KGS'),
  it(40, 588, `TGHU3970206 SEAL: ${seal2} 20GP 400 CARTONS 8,000 KGS`),
  it(40, 570, '1000 CARTONS SAID TO CONTAIN FROZEN SHRIMP'),
  it(40, 560, 'HS CODE: 030617'),
  it(40, 550, 'TOTAL 1000 PACKAGES  GROSS WEIGHT 20,500.00 KGS'),
], 1)).read

const hbl = bl('RKSHBL1', 'PSA45538', ['BRIGHT IMPORTS LLP'])
const mbl = bl('MEDU123456', 'PSA45538', RKS.split('\n'))
mbl.delivery_agent = null; mbl.delivery_agent_block = null
eq(hbl.consignee, 'BRIGHT IMPORTS LLP', 'hbl consignee')
eq(mbl.consignee_block?.split('\n').length >= 5, true, 'mbl consignee block read whole')
eq(hbl.hs_code, '030617', 'hs code')
eq(hbl.package_type, 'CARTONS', 'package type')

const facts = { shipper: 'Acme Exports Pvt. Ltd.', consignee: 'Bright Imports LLP', notifyParty: 'Same as consignee', bookingType: 'Import', containers: [] }
const p = planBlSync(hbl, mbl, facts, { vessel_name: 'MSC ANNA' }, RKS_DETAILS)
eq(p.issues, [], 'clean: no issues')
eq(p.unconfirmed, [], 'clean: nothing unconfirmed')
eq(p.ready, true, 'clean: ready')
eq(p.patch.vessel_name, undefined, 'never overwrites a field the booking has')
eq(p.patch.hbl_no, 'RKSHBL1', 'fills HBL no')
eq(p.patch.mbl_no, 'MEDU123456', 'fills MBL no')
eq(p.patch.number_of_containers, '2', 'fills number of containers')
eq(p.patch.hs_code, '030617', 'fills HS code')

const mblSeal = bl('MEDU123456', 'PSA99999', RKS.split('\n'))
const p2 = planBlSync(hbl, mblSeal, facts, {}, RKS_DETAILS)
eq(p2.ready, false, 'seal differs: not ready')
eq(p2.issues.some((i) => i.area === 'HBL against MBL'), true, 'seal difference listed')

const p3 = planBlSync(hbl, mbl, { ...facts, consignee: 'Other Traders' }, {}, RKS_DETAILS)
eq(p3.issues.some((i) => i.area === 'HBL consignee'), true, 'consignee against booking listed')

const mblWrong = bl('MEDU123456', 'PSA45538', RKS.replace('pricing@rks-global.com', 'ops@other.com').split('\n'))
const p4 = planBlSync(hbl, mblWrong, facts, {}, RKS_DETAILS)
eq(p4.issues.some((i) => i.area === 'MBL consignee'), true, 'wrong RKS mail on MBL consignee listed')

// 18 Dec (his RKSF2627000007): HBL "26100,000 KGS 20DC" against MBL "26100.000 KGS 20DRY" is the same container
for (const [v, n] of [['26100,000', 26100], ['26100.000', 26100], ['26.100,000', 26100], ['26,100.000', 26100], ['1,000', 1000], ['12500.00', 12500]]) eq(weightNum(v), n, `weight ${v}`)
for (const [a, b] of [['20DC', '20DRY'], ['20GP', '22G1'], ["40'HC", '40HQ'], ['45G1', '40 HIGH CUBE']]) eq(sameCType(a, b), true, `type ${a} = ${b}`)
eq(sameCType('40RF', '40HC'), false, '40RF is not 40HC')
const turk = (kg, type) => parseBl(linesFromItems([it(40, 800, 'B/L NO: GNW2601624EXY'), it(40, 600, `MSBU1993595 SEAL: EU31836986 ${type} 2 BLOCKS ${kg} KGS`)], 1)).read
const hT = turk('26100,000', '20DC'); const mT = turk('26100.000', '20DRY')
eq(hT.containers[0].gross_kg, '26100', 'HBL decimal comma weight')
eq(mT.containers[0].gross_kg, '26100', 'MBL decimal point weight')
eq(containerAgreement(hT, mT)[0].diffs, [], 'no difference between 20DC 26100,000 and 20DRY 26100.000')
eq(junk('Voyage No'), true, 'heading "Voyage No" is not a voyage')
eq(junk('Container No, Seal No'), true, 'heading is not a value')
eq(junk('XXXXXXXXXXXXXXXX'), true, 'masked box')

// 18 Dec fix 2 (Siddharth: "there is no missing details in the mbl and hbl ... it is in the same rectangle")
// GNW (Turkish) HBL labels print a dotted capital I: SHİPPER, NOTİFY, DELİVERY, PORT OF LOADİNG
const gnw = parseBl(linesFromItems([
  it(40, 800, 'SHİPPER'), it(320, 800, 'B/L NO: GNW2601624EXY'), it(40, 788, 'ACME EXPORTS PVT LTD'),
  it(40, 760, 'CONSİGNEE'), it(40, 748, 'BRIGHT IMPORTS LLP'),
  it(40, 720, 'NOTİFY PARTY'), it(40, 708, 'SAME AS CONSIGNEE'),
  it(40, 680, 'FOR DELİVERY OF GOODS PLEASE APPLY TO'),
  // the box runs in two columns: MOB and MAIL sit beside the GST line, PAN on the right of the city line
  it(40, 668, 'RKS GLOBAL LOGISTICS PVT LTD'), it(40, 658, 'CRESCENT BUSINESS SQUARE, 1009, 10TH FLOOR,'),
  it(40, 648, 'KHERANI ROAD, SAKI NAKA, ANDHERI EAST,'), it(40, 638, 'MUMBAI, MH, INDIA 400072'), it(190, 638, 'PAN: AAOCR7670N'),
  it(40, 628, 'GST: 27AAOCR7670N1ZE'), it(150, 628, 'MOB: 8655944515'), it(220, 628, 'MAIL: pricing@rks-global.com'),
  it(320, 680, 'PORT OF LOADİNG'), it(320, 668, 'MERSIN, TURKEY'),
], 1)).read
eq(gnw.shipper, 'ACME EXPORTS PVT LTD', 'dotted I SHIPPER label read')
eq(gnw.pol, 'MERSIN, TURKEY', 'dotted I PORT OF LOADING label read')
eq(ownDetailIssues(gnw.delivery_agent_block, RKS_DETAILS), [], 'MOB, MAIL and PAN beside the GST line are inside the box')
// a box read short still passes when the rest of RKS's details are printed elsewhere on that BL
eq(ownDetailIssues('RKS GLOBAL LOGISTICS PVT LTD\nCRESCENT BUSINESS SQUARE, 1009, 10TH FLOOR,\nKHERANI ROAD, SAKI NAKA, ANDHERI EAST,\nMUMBAI-400072', RKS_DETAILS, 'MOB :- 8655944515 MAIL: pricing@rks-global.com\nGST:27AAOCR7670N1ZE PAN AAOCR7670N'), [], 'short box, details elsewhere on the BL')
eq(ownDetailIssues('RKS GLOBAL LOGISTICS PVT LTD\nMUMBAI 400072', RKS_DETAILS, 'nothing else').some((i) => i.part === 'Mobile' && i.problem === 'missing'), true, 'detail printed nowhere is still missing')
// weights: a weight printed anywhere on the BL is not a difference
const wHbl = parseBl(linesFromItems([it(40, 800, 'B/L NO: GNW1'), it(40, 600, 'MSBU1993595 SEAL: EU31836986 20DC'), it(40, 560, 'GROSS WEIGHT'), it(300, 420, '26.100,000 KGS')], 1)).read
const wMbl = parseBl(linesFromItems([it(40, 800, 'B/L NO: MEDU1'), it(40, 600, 'MSBU1993595 SEAL: EU31836986 20DRY 26100.000 KGS'), it(40, 560, 'GROSS WEIGHT 26100.000 KGS')], 1)).read
const wp = planBlSync(wHbl, wMbl, { bookingType: 'Export', containers: [{ container_no: 'MSBU1993595', gross_kg: 26100 }] }, {}, RKS_DETAILS)
eq(wp.issues.filter((i) => /weight|kg/i.test(i.text)).map((i) => i.text), [], 'weight printed elsewhere on the HBL is not a difference')

// the HBL read took the tare (2200) but 26.100,000 is printed lower on the HBL: no difference, and the fill keeps 26100
const hTare = { containers: [], bl_no: 'GNW1', gross_weight_kg: '2200', _text: 'TARE 2200 KGS\nTOTAL GROSS WEIGHT\n26.100,000 KGS' }
const mGross = { containers: [], bl_no: 'MEDU1', gross_weight_kg: '26100', _text: 'GROSS 26100.000 KGS' }
eq(compareHblMbl(hTare, mGross).find((r) => r.key === 'gross_weight_kg').status, 'match', 'weight found lower on the HBL matches')
eq(agreedWeight(hTare, '2200', mGross, '26100'), '26100', 'fill keeps the weight printed on both BLs')
eq(compareHblMbl({ ...hTare, _text: 'TARE 2200 KGS' }, mGross).find((r) => r.key === 'gross_weight_kg').status, 'differs', 'weight printed nowhere on the HBL still differs')

// 18 Dec fix 3 (his two PDFs of RKSF2627000007): layouts seen on a GNW HBL and an MSC sea waybill
// GNW page 1 prints no box headings as text: the left half's three groups are shipper, consignee, notify
const noHead = parseBl(linesFromItems([
  it(370, 815, 'GNW2601624EXY'),
  it(55, 803, 'NSPC MERMER ITH.IHR.TIC.VE SAN. LTD. STI.'), it(55, 793, 'ONAC MAH. BUCAK BURDUR /TURKIYE'),
  it(55, 766, 'NITCO LIMITED'), it(55, 756, 'SILVASSA 396230, INDIA'),
  it(55, 733, 'SAME AS CONSIGNEE'),
  it(299, 700, "CARRYING VESSEL'S AGENT AT THE PORT OF DESTINATION:"), it(299, 688, 'RKS GLOBAL LOGISTICS PVT LTD'),
  it(299, 678, 'CRESENT BUSINESS SQUARE, 1009, 10TH FLOOR,'), it(299, 668, 'KHERANI ROAD, SAKI NAKA, ANDHERI EAST, MUMBAI,'),
  it(299, 658, 'MAHARASHTRA- 400072, INDIA. PAN NO. AAOCR7670N GST NO:'), it(299, 648, '27AAOCR7670N1ZE +91-86559-44515'), it(299, 638, 'PRICING@RKS-GLOBAL.COM'),
  it(55, 668, 'MED BEYKOZ AX640R'), it(55, 650, 'ANTALYA'), it(180, 650, 'NHAVA SHEVA,INDIA'),
  it(421, 580, '454.730,00 KG'),
], 1)).read
eq([noHead.shipper, noHead.consignee, noHead.notify_party], ['NSPC MERMER ITH.IHR.TIC.VE SAN. LTD. STI.', 'NITCO LIMITED', 'SAME AS CONSIGNEE'], 'parties of a form with no printed headings')
eq(noHead.delivery_agent, 'RKS GLOBAL LOGISTICS PVT LTD', "CARRYING VESSEL'S AGENT AT THE PORT OF DESTINATION is the delivery agent")
eq(ownDetailIssues(noHead.delivery_agent_block, RKS_DETAILS, noHead._text), [], 'CRESENT for CRESCENT and +91-86559-44515 still pass')
// value to the right of its heading; a longer heading is not the one looked for; seal two rows under the container; date under its heading
const msc = parseBl(linesFromItems([
  it(306, 830, 'SEA WAYBILL No.'), it(459, 830, 'MEDUAT456830'),
  it(25, 790, 'CONSIGNEE:'), it(304, 800, "CARRIER'S AGENTS ENDORSEMENTS: (Include Agent(s) at POD)"),
  it(25, 782, 'RKS GLOBAL LOGISTICS PVT LTD'), it(214, 782, '*PAN NO. AAOCR7670N'), it(330, 782, 'Lloyds/IMO Number: 9064748'),
  it(214, 775, 'MOB :- 8655944515,'), it(25, 770, 'CRESCENT BUSINESS SQUARE, 1009, 10TH FLOOR,'), it(214, 770, 'PRICING@RKS-GLOBAL.COM'),
  it(25, 762, 'KHERANI ROAD, SAKI NAKA , ANDHERI EAST MUMBAI -400072'), it(25, 752, 'GST:27AAOCR7670N1ZE*'),
  it(25, 740, 'NOTIFY PARTIES :'), it(306, 734, 'PORT OF DISCHARGE AGENT:'), it(306, 726, 'MSC AGENCY (INDIA) PVT. LTD.'),
  it(26, 700, 'VESSEL AND VOYAGE NO(see Clause 8 & 9)'), it(240, 700, 'PORT OF LOADING'), it(25, 690, 'MED BEYKOZ - AX640R'), it(240, 690, 'Antalya'),
  it(216, 675, 'PORT OF DISCHARGE'), it(216, 665, 'Nhava Sheva, INDIA'),
  it(26, 600, 'CAIU6614651'), it(141, 600, '2 PACKAGE(S) 2 BLOCKS'), it(452, 600, '27,980.000 kgs.'), it(26, 591, "20' DRY VAN"),
  it(26, 570, 'Seal Number:'), it(27, 559, 'EU31836960'), it(27, 552, 'Tare Weight: 2.100 kgs.'),
  it(24, 400, 'PLACE AND DATE OF ISSUE'), it(193, 400, 'SHIPPED ON BOARD DATE'), it(147, 391, 'MSC Antalya'), it(192, 386, '11-Oct-2026'), it(143, 377, '12-Oct-2026'),
], 1)).read
eq(msc.bl_no, 'MEDUAT456830', 'BL number to the right of its heading')
eq(msc.pod, 'Nhava Sheva, INDIA', 'PORT OF DISCHARGE AGENT is not the port of discharge')
eq(msc.containers[0].seal, 'EU31836960', 'seal two rows under the container')
eq(msc.bl_date, '2026-10-12', 'issue date under its heading')
eq(/IMO|ENDORSEMENTS/.test(msc.consignee_block), false, 'consignee box stops before the next column')
eq(ownDetailIssues(msc.consignee_block, RKS_DETAILS, msc._text), [], 'MSC consignee box with MOB, MAIL and PAN in its second column')
eq(compareHblMbl(noHead, msc).filter((r) => r.key === 'pol' || r.key === 'pod').map((r) => r.status), ['match', 'match'], 'ports printed with no heading on the HBL')

if (bad) { console.error(`${bad} failed`); process.exit(1) }
console.log('bl-sync ok')
