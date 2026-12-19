// 18 Dec (Siddharth): RKS details on the MBL consignee / HBL delivery agent, HBL vs MBL vs booking, fill only when clean.
// Run: node tests/booking/bl-sync.test.mjs
import { linesFromItems, parseBl, junk, weightNum } from '../../src/lib/blParse.ts'
import { containerAgreement, sameCType, compareHblMbl, agreedWeight, sameParty, printedOn, agreedText } from '../../src/lib/blCompare.ts'
import { ownDetailIssues, RKS_DETAILS, fixOcrOwn } from '../../src/lib/blOwnDetails.ts'
import { planBlSync } from '../../src/lib/blSyncPlan.ts'
import { applyShown, layoutKeyOf, sameLayout, teachFieldOf } from '../../src/lib/blTeach.ts'

let bad = 0
// reads made up for one check have no SOB date: read them as drafts, where the SOB date is not asked for (tested below)
const DRAFTS = { finals: { HBL: false, MBL: false } }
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
  it(320, 530, 'SHIPPED ON BOARD 18.09.2026'),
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

// ---- 18 Dec, round 4 (Siddharth: "Refine the system so thay it makes no mistakes"), cases from his Check and sync all run ----
// party names: the same name, whatever legal words follow
eq(sameParty('NSPC MERMER ITHALAT IHRACAT TICARET VE SANAYI LIMI', 'NSPC MERMER ITH.IHR.TIC.VE'), true, 'NSPC MERMER long and short')
eq(sameParty('SANATA MERMER ITH. IHR. SAN. TIC. LTD. STI.', 'SANTA MERMER'), true, 'one-letter slip in the name')
eq(sameParty('DBC MERMER MADENCILIK SAN.VE TIC. LTD. STI.', 'DBC MERMER'), true, 'DBC MERMER')
eq(sameParty('NSPC MERMER', 'EMOTION MERMER'), false, 'another company')
eq(sameParty('NITCO LTD.', 'NITCO LIMITED'), true, 'NITCO')
// OCR look-alike letters in our GST / PAN
eq(fixOcrOwn('GST NO: 27AA0CR7670N1ZE PAN AAOCR767ON'), 'GST NO: 27AAOCR7670N1ZE PAN AAOCR7670N', 'OCR 0/O fixed in our GST and PAN')
eq(fixOcrOwn('GST NUMBER: 26AAACN1674N1Z6'), 'GST NUMBER: 26AAACN1674N1Z6', 'another GST left alone')

// VGL HBL (RKSF2627000011-14, 28, 30): "Consigned to order of", "Notify address", container table with a Seals column and bare weights
const vgl = parseBl(linesFromItems([
  it(30, 800, 'Shipper'), it(330, 800, 'Bill of Lading No.'),
  it(30, 790, 'NSPC MERMER ITHALAT IHRACAT TICARET VE SANAYI LIMI'), it(330, 790, 'H701583231'),
  it(30, 780, 'BUCAK / BURDUR'),
  it(30, 765, 'Consigned to order of'),
  it(30, 755, 'NITCO LTD.'), it(30, 745, 'SR NO : 176/1/3 SILLI VILLAGE'),
  it(30, 730, 'Notify address'), it(30, 720, 'Same as Consignee'),
  it(30, 700, 'Ocean vessel'), it(200, 700, 'Port of loading'),
  it(30, 690, 'MED CESME - DO646R'), it(200, 690, 'MERSIN - TURKEY'),
  it(30, 675, 'Port of discharge'), it(200, 675, 'Place of delivery'),
  it(30, 665, 'NHAVA SHEVA (JAWAHARLAL NEHRU) - INDIA'), it(250, 665, 'ICD TUMB'),
  it(30, 645, 'Marks and Numbers'), it(120, 645, 'No. & Kind Pkgs Description of Goods'), it(400, 645, 'Cargo Weight (kg)'), it(500, 645, 'Volume (m³)'),
  it(120, 635, '18 Packages 20ft GP x 2'), it(400, 635, '53620'), it(500, 635, '19.70'),
  it(120, 625, 'STC 18 Packages'),
  it(30, 600, 'Container'), it(110, 600, 'Seals'), it(180, 600, 'Type'), it(240, 600, 'Cargo Weight (kg)'), it(330, 600, 'Tare Weight (kg)'), it(420, 600, 'Volume (m³)'), it(480, 600, 'Packages'), it(540, 600, 'Mode'),
  it(30, 590, 'FCIU3916738'), it(110, 590, 'EU31393751'), it(180, 590, '20ft GP'), it(240, 590, '25740'), it(330, 590, '2280'), it(420, 590, '9.64'), it(480, 590, '2 PKGS'), it(540, 590, 'CY/CY'),
  it(30, 580, 'MEDU5809372'), it(110, 580, 'EU31393753'), it(180, 580, '20ft GP'), it(240, 580, '27880'), it(330, 580, '2280'), it(420, 580, '8.82'), it(480, 580, '16 PKGS'), it(540, 580, 'CY/CY'),
], 1)).read
eq(vgl.consignee, 'NITCO LTD.', 'VGL consignee under "Consigned to order of"')
eq(vgl.notify_party, 'Same as Consignee', 'VGL notify under "Notify address"')
eq(/NITCO/.test(vgl.shipper_block ?? ''), false, 'VGL shipper box stops at "Consigned to order of"')
eq(vgl.containers.map((c) => [c.no, c.seal, c.type, c.packages, c.gross_kg]), [['FCIU3916738', 'EU31393751', '20GP', '2', '25740'], ['MEDU5809372', 'EU31393753', '20GP', '16', '27880']], 'VGL rows: seal, type, packages, cargo weight')
eq(vgl.packages, '18', 'VGL packages: 18, not the 20 of "20ft GP"')
eq(vgl.gross_weight_kg, '53620', 'VGL gross weight under Cargo Weight (kg)')

// Gemline HBL (RKSF2627000009): the vessel printed under the voyage heading, "Please delivery apply to", seal bare under the row
const gem = parseBl(linesFromItems([
  it(30, 800, 'Shipper'), it(330, 800, 'B/L No.'),
  it(30, 790, 'DBC MERMER MADENCILIK SAN.VE TIC. LTD. STI.'), it(330, 790, 'GEM02026- 33978'),
  it(30, 770, 'Consignee'), it(30, 760, 'TO ORDER RBL BANK LIMITED'),
  it(30, 740, 'Notify Address'), it(300, 740, 'Please delivery apply to'),
  it(30, 730, 'NITCO LTD.'), it(300, 730, 'RKS Global Logistics Pvt Ltd.'),
  it(30, 720, 'SR NO: 176/1/3'), it(300, 720, 'Crescent Business Square, 1009, 10th floor,'),
  it(30, 710, 'GST NUMBER: 26AAACN1674N1Z6'), it(300, 710, 'Kherani Road,Saki naka , Andheri East'),
  it(30, 700, 'PAN NUMBER :AAACN1674N'), it(300, 700, 'Mumbai -400072 Mob :- 8655944515,'), it(300, 690, 'pricing@rks-global.com'),
  it(30, 670, 'Vessel'), it(130, 670, 'Voyage No.'), it(260, 670, 'Place of Receipt'), it(400, 670, 'Booking No.'),
  it(115, 660, 'AL SEEF'), it(230, 660, '0004'),
  it(30, 645, 'Port of Loading'), it(160, 645, 'Port of Discharge'), it(300, 645, 'Place of Delivery'),
  it(30, 635, 'MERSIN PORT TURKIYE'), it(160, 635, 'NHAVA SHEVA PORT INDIA'),
  it(30, 610, 'Marks and Numbers'), it(150, 610, 'Number and kind of packages; description of goods'), it(420, 610, 'Gross Weight Measurement'),
  it(30, 600, 'HJCU8366827'), it(110, 600, '20 DC'), it(150, 600, '1 BLOCKS'), it(220, 600, 'ROUGH MARBLE BLOCK'), it(420, 600, '23,740.00 KGS'),
  it(30, 590, 'T012930'),
], 1)).read
eq(gem.vessel, 'AL SEEF', 'Gemline vessel: not the port of loading')
eq(gem.voyage, '0004', 'Gemline voyage: not the vessel')
eq(/RKS Global/.test(gem.delivery_agent_block ?? ''), true, 'Gemline "Please delivery apply to" box')
eq(gem.containers[0].seal, 'T012930', 'a seal printed alone right under the container number')

// CMA CGM / Seaglory style (RKSF2627000017): numbered box headings, seals alone under the row, weights without KG, TOTAL line
const sgl = parseBl(linesFromItems([
  it(30, 800, '(1) SHIPPER/EXPORTER'), it(300, 800, '(5) B/L NUMBER'),
  it(30, 790, 'SANATA MERMER ITH. IHR. SAN. TIC. LTD. STI.'), it(300, 790, 'SGL26SE00116'),
  it(30, 765, '(2) CONSIGNEE OR ORDER'), it(300, 765, '(7) FORWARDING AGENTS (Name & address - references)'),
  it(30, 755, 'TO ORDER OF HDFC BANK LTD.'),
  it(30, 735, '(3) NOTIFY PARTY'), it(300, 735, '(8) FOR DELIVERY OF THE GOODS APPLY TO:'),
  it(30, 725, 'NITCO LIMITED'), it(300, 725, 'RKS GLOBAL LOGISTICS PVT. LTD.'),
  it(30, 705, '(9) VESSEL'), it(300, 705, '(10) PLACE OF RECEIPT (For Combined Transport only)'),
  it(30, 695, 'CMA CGM CHOPIN / NCL030N19'),
  it(30, 680, '(11) PORT OF LOADING'), it(160, 680, '(12) PORT OF DISCHARGE'), it(300, 680, '(13) FINAL DESTINATION (For Combined Transport only)'),
  it(30, 670, 'MERSIN PORT'), it(160, 670, 'NHAVA SHEVA'),
  it(30, 645, 'CTR & SEAL NO.'), it(150, 645, 'PACKAGES'), it(420, 645, 'WEIGHT KG'), it(500, 645, 'CBM'),
  it(30, 635, 'ECMU2685375'), it(150, 635, '1 BLOCK'), it(200, 635, 'ROUGH MARBLE BLOCKS'), it(420, 635, '25.320,00'), it(500, 635, '9.26'),
  it(30, 625, '20DC'), it(150, 625, 'HS CODE: 251512000000'),
  it(30, 615, 'K0262130'),
  it(30, 605, 'CMAU2387188'), it(150, 605, '2 BLOCKS'), it(200, 605, 'ROUGH MARBLE BLOCKS'), it(420, 605, '27.060,00'), it(500, 605, '9.18'),
  it(30, 595, '20DC'), it(150, 595, 'HS CODE: 251512000000'),
  it(30, 585, 'K0262111'),
  it(30, 570, 'TOTAL'), it(150, 570, '3 BLOCKS'), it(400, 570, 'KG'), it(500, 570, '18.440'),
  it(420, 560, '52.380,00'),
], 1)).read
eq(sgl.shipper?.startsWith('SANATA MERMER'), true, 'numbered shipper heading, not "EXPORTER"')
eq(sgl.consignee, 'TO ORDER OF HDFC BANK LTD.', 'numbered consignee heading')
eq(sgl.notify_party, 'NITCO LIMITED', 'numbered notify heading')
eq(/RKS GLOBAL/.test(sgl.delivery_agent_block ?? ''), true, '"FOR DELIVERY OF THE GOODS APPLY TO"')
eq([sgl.vessel, sgl.voyage], ['CMA CGM CHOPIN', 'NCL030N19'], 'numbered vessel heading')
eq([sgl.pol, sgl.pod], ['MERSIN PORT', 'NHAVA SHEVA'], 'numbered port headings, not the next heading')
eq(sgl.containers.map((c) => [c.seal, c.packages, c.gross_kg]), [['K0262130', '1', '25320'], ['K0262111', '2', '27060']], 'seals alone under the row, weights without KG')
eq(sgl.packages, '3', 'TOTAL line wins')

// Transnational MBL (RKSF2627000009): "Gross Weight(KG)" beside "Measurement(CBM/M3)", PACKAGES heading over the first row's count
const tns = parseBl(linesFromItems([
  it(30, 800, 'Shipper'), it(300, 800, 'B/L No. TNSTRMERINNSA26004'),
  it(30, 790, 'GEMLINE DENIZCILIK'),
  it(30, 770, 'Consignee'), it(30, 760, 'RKS GLOBAL LOGISTICS PVT LTD.'),
  it(30, 700, 'Marks and Numbers'), it(120, 700, 'No of Pkgs.'), it(200, 700, 'Description of Goods'), it(380, 700, 'Gross Weight(KG)'), it(470, 700, 'Measurement(CBM/M3)'),
  it(120, 690, '27'), it(380, 690, '52040.000'), it(470, 690, '17.870'),
  it(120, 680, 'BLOCKS'), it(200, 680, '2X20GP FCL/FCL CY/CY CONTAINERS STC:'),
  it(30, 600, 'CONTAINER'), it(90, 600, 'TYPE'), it(130, 600, 'SEAL No'), it(190, 600, 'PACKAGES'), it(260, 600, 'NET WT(KGS) GR WT(KGS)'), it(400, 600, 'CBM'),
  it(30, 590, 'GLDU5006893 20GP'), it(130, 590, 'T012963'), it(190, 590, '3 BLOCKS'), it(260, 590, '26320.000'), it(320, 590, '26320.000'), it(400, 590, '9.28'),
  it(30, 580, 'HJCU8366827 20GP'), it(130, 580, 'T012930'), it(190, 580, '24 BLOCKS'), it(260, 580, '25720.000'), it(320, 580, '25720.000'), it(400, 580, '8.59'),
], 1)).read
eq(tns.gross_weight_kg, '52040', 'gross weight is not the 3 of "M3"')
eq(tns.packages, '27', 'packages: the 27 under "No of Pkgs.", not the first row\'s 3')
eq(tns.containers.map((c) => [c.seal, c.gross_kg]), [['T012963', '26320'], ['T012930', '25720']], 'MBL rows: seal and weight columns')

// vessel and voyage printed on the BL count, and the fill takes the one printed on both BLs
const hv = { containers: [], vessel: 'MERSIN PORT TURKIYE', voyage: 'AL SEEF', _text: 'Vessel  Voyage No.\nAL SEEF  0004\nMERSIN PORT TURKIYE' }
const mv = { containers: [], vessel: 'AL SEEF', voyage: '0004', _text: 'AL SEEF / 0004 MERSIN, TURKEY' }
eq(printedOn(hv, 'AL SEEF', 4), true, 'vessel printed on the HBL')
eq(agreedText(hv, hv.vessel, mv, mv.vessel), 'AL SEEF', 'fill takes the vessel printed on both')
eq(compareHblMbl(hv, mv).filter((r) => r.key === 'vessel' || r.key === 'voyage').map((r) => r.status), ['match', 'match'], 'HBL/MBL vessel and voyage agree when printed on both')

// our box read from a neighbouring box, our details printed in full elsewhere on the BL: no discrepancy
const nb = planBlSync({ containers: [], delivery_agent_block: 'NITCO LTD.\nSILVASSA', _text: RKS }, { containers: [], consignee_block: RKS, _text: RKS }, { bookingType: 'Import', containers: [] }, {}, RKS_DETAILS, DRAFTS)
eq(nb.issues, [], 'details printed elsewhere on the BL are found')

// Global Cargo System HBL, scanned (RKSF2627000010): "Application of delivery must be made to", label small print, freight heading
// naming both words, vessel and voyage in one cell, weights with no unit
{
const gcsRows = [
 ['Shipper', 'Application ofdelivery must be made to:'],
 ['PRECIOUSCOLOURS UNIPESSOAL,LDA', 'RKS GLOBAL LOGISTICS PVT LTD.'],
 ['AVENIDA DA IGREJA N.2 RC ESQ', 'CRESCENT BUSINESS SQUARE, 1009, 10TH FLOOR,'],
 ['2480-301 PORTO DE MOS', 'KHERANI ROAD, SAKI NAKA,'],
 ['PORTUGAL', 'ANDHERI EAST, MUMBAI - 400072.'],
 ['PT516175785', 'MOB : +91 86559 44515'],
 ['', 'EMAIL: pricing@rks-global.com'],
 ['Consignee (if"to Order so indicate):'],
 ['SHAYNA GROUPS'],
 ['SHOP NO.41 (LOWER), GROUND FLOOR, CITY MALL'],
 ['IEC CODE : ATNPN 2284P PAN N : ATNPN2284P', 'Notify party (No claim shall attach forfailure to notity):'],
 ['GST:27ATNPN2284P1ZT', 'SHAYNA GROUPS'],
 ['Vessel', 'Port Of Discharge', 'Place of Delivery'],
 ['MSC AURORA 1S645R', 'NHAVA SHEVA', 'ICD TUMB'],
 ['4 BLOCKS', '55,700.000 KG'],
 ['MEDU1213702', '1x 20 Ft.Dry Van STC', '27,900.000 KGY'],
 ['SEAL:FJ21507587', '2 BLOCKS ROUGH MARBLE BLOCKS'],
 ['HPCU2360146', '1x 20 Ft.Dry Van STC', '27,800.000'],
 ['SEAL:FJ21507589', '2 BLOCKS ROUGH MARBLE BLOCKS'],
 ['FREIGHT COLLECT'],
 ['Freight and Charges (indicate whether prepaid orcollect)', 'RECEIVED by the carrier'],
]

const gl = gcsRows.map((r, i) => { const cells = r.map((t, k) => ({ x: [20, 320, 520][k], text: t })).filter((c) => c.text); return { y: 1000 - i * 14, cells, text: cells.map((c) => c.text).join('  ') } })
const g = parseBl(gl).read
eq([g.consignee, g.notify_party, g.delivery_agent], ['SHAYNA GROUPS', 'SHAYNA GROUPS', 'RKS GLOBAL LOGISTICS PVT LTD.'], 'GCS parties')
eq(g.freight_terms, 'Collect', 'FREIGHT COLLECT beats the "prepaid or collect" heading')
eq([g.vessel, g.voyage], ['MSC AURORA', 'IS645R'], 'vessel and OCR voyage in one cell')
eq(g.containers.map((c) => [c.seal, c.gross_kg]), [['FJ21507587', '27900'], ['FJ21507589', '27800']], 'GCS seals and weights')
eq(parseBl([{ y: 900, cells: [{ x: 20, text: 'Collect' }], text: 'Collect' }, { y: 880, cells: [{ x: 20, text: 'Freight prepaid shipments will be released to consignee' }], text: 'Freight prepaid shipments will be released to consignee' }]).read.freight_terms, 'Collect', 'terms sentence is not the freight term')
}

// 19 Dec: showing the reader where a value is (blTeach.ts)
{
  const mk = (rows) => rows.map((t, i) => ({ y: -10000 + 800 - i * 12, cells: [{ x: 20, text: t }], text: t }))
  const a = layoutKeyOf(mk(['MEDITERRANEAN SHIPPING COMPANY S.A. SEA WAYBILL No. MEDUOG453766', 'NOT NEGOTIABLE - COPY']))
  const b = layoutKeyOf(mk(['MEDITERRANEAN SHIPPING COMPANY S.A. SEA WAYBILL No. MEDUOG999999', 'NOT NEGOTIABLE - COPY']))
  eq(a.key, b.key, 'same issuer heading, different BL number: same layout')
  eq(sameLayout(a.key, a.key.replace('SHIPPING', 'SHIPP1NG').replace(/1/g, 'I').replace('MEDITERRANEAN', 'MEDITERRANEAM')), true, 'an OCR slip still matches the layout')
  eq(sameLayout(a.key, layoutKeyOf(mk(['GLOBAL CARGO SYSTEM EXPRESS BILL OF LADING'])).key), false, 'another issuer is another layout')
  eq([teachFieldOf('MBL consignee'), teachFieldOf('HBL notify party'), teachFieldOf('HBL against MBL', 'voyage'), teachFieldOf('HBL against MBL', 'c:MSKU1234565'), teachFieldOf('Containers', 'containers')], ['own', 'notify_party', 'voyage', 'containers', 'containers'], 'which field a discrepancy teaches')
  const base = { containers: [], consignee: 'RKS GLOBAL LOGISTICS PVT LTD.', consignee_block: 'RKS GLOBAL LOGISTICS PVT LTD.\nMOB : +91 86559 44515', _text: 'RKS GLOBAL LOGISTICS PVT LTD.' }
  const shown = applyShown(base, 'MBL', 'own', 'RKS GLOBAL LOGISTICS PVT LTD.\nCRESCENT BUSINESS SQUARE, 1009, 10TH FLOOR, KHERANI ROAD, SAKI NAKA, ANDHERI EAST, MUMBAI 400072\nMOB : +91 86559 44515 MAIL: pricing@rks-global.com\nGST: 27AAOCR7670N1ZE PAN: AAOCR7670N')
  eq(ownDetailIssues(shown.consignee_block, RKS_DETAILS, shown._text), [], 'our box shown on the page: every detail found')
  const plan2 = planBlSync({ containers: [], delivery_agent_block: shown.consignee_block, _text: shown._text }, shown, { bookingType: 'Import', containers: [] }, {}, RKS_DETAILS)
  eq(plan2.issues.filter((x) => x.key === 'own'), [], 'no own-details discrepancy after it is shown')
  eq(applyShown({ containers: [] }, 'HBL', 'voyage', 'MSC AURORA IS645R').voyage, 'IS645R', 'voyage from a shown cell')
  eq(applyShown({ containers: [] }, 'HBL', 'gross_weight_kg', '55,700.000 KGS').gross_weight_kg, '55700', 'weight from a shown cell')
  eq(applyShown({ containers: [] }, 'HBL', 'freight_terms', 'FREIGHT COLLECT').freight_terms, 'Collect', 'freight terms from a shown cell')
  const p3 = planBlSync({ containers: [], shipper: 'X CO' }, { containers: [] }, { bookingType: 'Export', shipper: 'Y LTD', containers: [] }, {}, null, DRAFTS)
  eq(p3.issues.map((x) => [x.slot, x.key]), [['HBL', 'shipper']], 'an issue says which BL and field it is about')
}

// 19 Dec: Show where for the container table, and "Use BL value" where the booking is wrong
{
  const table = 'CONTAINER NO.  SEAL NO.  TYPE  PACKAGES  GROSS WEIGHT\nMSCU1234565  FJ210011  40HC  10 BLOCKS  26,100.000 KGS\nTGHU9876540  FJ210022  40HC  12 BLOCKS  27,300.000 KGS'
  const before = { containers: [{ no: 'MSCU1234565', seal: 'FJIOOI', type: '40HC' }, { no: 'TCLU1111111', seal: 'X1' }] }
  const after = applyShown(before, 'HBL', 'containers', table)
  eq(after.containers.map((c) => [c.no, c.seal]), [['MSCU1234565', 'FJ210011'], ['TCLU1111111', 'X1'], ['TGHU9876540', 'FJ210022']], 'shown container table: seal fixed, other kept, new added')
  eq(applyShown(before, 'HBL', 'containers', 'nothing here').containers, before.containers, 'a box with no container changes nothing')
  eq(teachFieldOf('HBL against the booking', 'seal:MSCU1234565'), 'containers', 'a seal against the booking teaches the container table')
  const h = { containers: [{ no: 'MSCU1234565', seal: 'FJ210011' }], voyage: 'IS645R', vessel: 'MSC AURORA', bl_no: 'GCS123', freight_terms: 'Collect' }
  const m = { containers: [{ no: 'MSCU1234565', seal: 'FJ210011' }], voyage: 'IS645R', vessel: 'MSC AURORA' }
  const facts = { bookingType: 'Export', voyage: 'IS647E', vessel: 'MSC AURORA', hblNo: 'GCS999', freightTerms: { HBL: 'Prepaid' }, containers: [{ no: 'MSCU1234565', seal: 'FJ9999' }] }
  const p4 = planBlSync(h, m, facts, {}, null)
  const offer = (k, s) => p4.issues.find((x) => x.key === k && x.slot === s)?.use ?? null
  eq(offer('voyage', 'HBL'), { field: 'voyage_no', value: 'IS645R' }, 'voyage: both BLs say IS645R, booking IS647E: offer the BL value')
  eq(offer('bl_no', 'HBL'), { field: 'hbl_no', value: 'GCS123' }, 'HBL number offered')
  eq(offer('freight_terms', 'HBL'), { field: 'hbl_freight_terms', value: 'Collect' }, 'freight terms offered')
  eq(offer('seal:MSCU1234565', 'HBL'), { field: 'seal_no', value: 'FJ210011', container: 'MSCU1234565' }, 'seal offered when both BLs agree')
  const p5 = planBlSync({ ...h, voyage: 'IS645R' }, { ...m, voyage: 'AB111C' }, facts, {}, null)
  eq(p5.issues.filter((x) => x.key === 'voyage' && x.use).length, 0, 'BLs disagree on the voyage: nothing offered')
}

// 19 Dec (Ameya): when cross-checking the HBL and MBL, a container, seal, type or package count printed anywhere on the other BL counts
{
  const h = { containers: [{ no: 'MSCU1234565', seal: 'FJ210011', type: '40HC', packages: '120', valid: true }, { no: 'TGHU7654321', seal: 'FJ210012', valid: true }], _text: 'CONTAINER MSCU1234565 SEAL FJ210011' }
  // the MBL's table missed TGHU7654321, but the number is printed in its description; its table read the wrong seal for MSCU1234565
  const m = { containers: [{ no: 'MSCU 123456-5', seal: 'FJ219999', type: "40' HIGH CUBE", packages: '12', valid: true }], _text: 'SAID TO CONTAIN 120 PKGS\nTGHU 765432 1 SEAL FJ210012\nMSCU1234565 SEAL FJ210011 / FJ219999' }
  const ag = containerAgreement(h, m)
  eq(ag.map((a) => [a.no, a.both, a.diffs.length]), [['MSCU1234565', true, 0], ['TGHU7654321', true, 0]], 'containers found anywhere on the other BL count as on both, seal and packages printed there count as the same')
  eq(ag[0].merged.seal, 'FJ210011', 'the seal printed on both BLs is the one filled')
  const row = compareHblMbl(h, m).find((r) => r.key === 'containers')
  eq(row.status, 'match', 'containers row matches when every number is printed on the other BL')
  const lone = containerAgreement({ containers: [{ no: 'MSCU1234565', valid: true }], _text: '' }, { containers: [], _text: 'NOTHING HERE' })
  eq(lone.map((a) => [a.both, a.diffs[0]?.field]), [[false, 'on the BL']], 'a number not printed anywhere on the other BL is still held')
  const noTable = containerAgreement({ containers: [{ no: 'MSCU1234565', valid: true }], _text: '' }, { containers: [], _text: 'CNTR: MSCU1234565' })
  eq(noTable.map((a) => a.both), [true], 'the other BL had no container table but prints the number')
  const plan = planBlSync({ containers: [{ no: 'MSCU1234565', valid: true }], _text: '' }, { containers: [], _text: 'CNTR: MSCU1234565' }, { containers: [] }, {}, null)
  eq(plan.unconfirmed.some((u) => u.key === 'containers'), false, 'no "not cross-checked" when the number is printed on the other BL')
  eq(plan.patch.number_of_containers, '1', 'number of containers counts the ones on both')
}

// 19 Dec (Ameya: "make sure the MBL and HBL finals have SOB dates", drafts checked too, "check the HBL against the SI draft")
{
  const sob = { containers: [], sob_date: '2026-09-18' }
  const noSob = planBlSync({ containers: [] }, { containers: [] }, { bookingType: 'Export', containers: [] }, {}, null)
  eq(noSob.issues.filter((x) => x.key === 'sob_date').map((x) => x.area), ['HBL SOB date', 'MBL SOB date'], 'finals with no SOB date are flagged')
  eq(planBlSync(sob, sob, { bookingType: 'Export', containers: [] }, {}, null).issues.filter((x) => x.key === 'sob_date'), [], 'finals with SOB dates pass')
  const ocr = planBlSync({ containers: [], _method: 'ocr' }, sob, { bookingType: 'Export', containers: [] }, {}, null)
  eq(ocr.unconfirmed.filter((x) => x.key === 'sob_date').map((x) => x.area), ['HBL SOB date'], 'a scan with no SOB date read is left to check by eye')
  const dr = planBlSync({ containers: [] }, { containers: [] }, { bookingType: 'Export', containers: [] }, {}, null, { finals: { HBL: false, MBL: true } })
  eq(dr.issues.filter((x) => x.key === 'sob_date').map((x) => x.area), ['MBL SOB date'], 'a draft HBL is not asked for an SOB date')
  // a clean pair: drafts are ready but do not fill; finals fill
  const pairOk = planBlSync(hbl, mbl, facts, {}, RKS_DETAILS)
  eq([pairOk.ready, pairOk.fillable, pairOk.finalPair], [true, true, true], 'clean finals fill')
  const pairDr = planBlSync(hbl, mbl, facts, {}, RKS_DETAILS, { finals: { HBL: true, MBL: false } })
  eq([pairDr.ready, pairDr.fillable, pairDr.finalPair], [true, false, false], 'a final HBL with an MBL draft is checked, not filled')
  // HBL against the SI: parties compared, no MBL number or SOB asked of the SI, filled once the HBL is final
  const si = { ...mbl, bl_no: null, sob_date: null, consignee_block: null, consignee: hbl.consignee }
  const ps = planBlSync(hbl, si, facts, {}, RKS_DETAILS, { finals: { HBL: true, MBL: false }, against: 'SI' })
  eq(ps.issues.map((x) => x.area), [], 'HBL against a matching SI: nothing disagrees')
  eq([ps.fillable, ps.patch.mbl_no ?? null], [true, null], 'HBL against the SI fills, with no MBL number from the SI')
  const ps2 = planBlSync(hbl, { ...si, shipper: 'SOMEONE ELSE TRADING CO' }, facts, {}, RKS_DETAILS, { finals: { HBL: true, MBL: false }, against: 'SI' })
  eq(ps2.issues.filter((x) => x.area === 'HBL against SI' && x.key === 'shipper').length, 1, 'a different shipper on the SI is flagged')
}

if (bad) { console.error(`${bad} failed`); process.exit(1) }
console.log('bl-sync ok')
