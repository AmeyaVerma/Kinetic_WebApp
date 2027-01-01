// 21 Dec (Siddharth: "Make sure the BL maker is perfect"): the Kinetic BL number (KL + POL + POD + 6 digits) and the BL boxes
// that are worked out: TO ORDER, SAME AS CONSIGNEE, vessel and place of transhipment. Run: node tests/booking/bl-maker.test.mjs
import { blLane, blNumberLaneProblem, portLocode, formatKlBlNumber } from '../../src/lib/pdf/klBlNumber.ts'
import { applyBlEdits, blEditDefaults, readBlEdits } from '../../src/lib/pdf/klBlEdits.ts'
import { consigneeBox, notifyBox, vesselAndRoute, isTranshipped, placeOf } from '../../src/lib/pdf/blRoute.ts'

let bad = 0
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', m, '=>', JSON.stringify(a), 'expected', JSON.stringify(b)); bad++ } }

// Kinetic's Ports master as it was on 21 Dec (Bandar Abbas missing, Nhava Sheva under its long name)
const ports = [
  { name: 'Jawaharlal Nehru (Nhava Sheva)', code: 'INNSA' }, { name: 'Jebel Ali', code: 'AEJEA' }, { name: 'Sohar', code: 'OMSOH' },
  { name: 'Umm Qasr Port', code: 'IQUQR' }, { name: 'Mundra', code: 'INMUN' }, { name: 'Khor al Fakkan', code: 'AEKLF' },
  { name: 'Port Klang (Pelabuhan Klang)', code: 'MYPKG' }, { name: 'Jeddah', code: 'SAJED' },
]

// 1. every port name on the 62 loaded bookings gets its code
const names = { 'NHAVA SHEVA': 'INNSA', SOHAR: 'OMSOH', 'PORT KLANG': 'MYPKG', 'KHOR AL FAKKAN': 'AEKLF', 'BANDAR ABBAS': 'IRBND', 'JEBEL ALI': 'AEJEA',
  'UMM QASR PORT': 'IQUQR', MUNDRA: 'INMUN', JEDDAH: 'SAJED', 'MUNDRA PORT SEZ': 'INMUN', 'JEBEL ALI ,UAE': 'AEJEA', 'SOHAR PORT': 'OMSOH' }
for (const [n, c] of Object.entries(names)) eq(portLocode(n, ports), c, 'code for ' + n)
eq(portLocode('CHENNAI', ports), null, 'an unknown port gives no code (never a guess)')
eq(portLocode('', ports), null, 'a blank port gives no code')
eq(portLocode('Twin', [{ name: 'Twin', code: 'AAONE' }, { name: 'Twin', code: 'AATWO' }]), null, 'two codes for one name: refused')

// 2. his two examples
const soh = blLane({ pol: 'SOHAR', pod: 'NHAVA SHEVA' }, ports)
eq(formatKlBlNumber(soh.pol, soh.pod, 0), 'KLSOHNSA000000', 'Sohar to Nhava Sheva')
const bnd = blLane({ pol: 'BANDAR ABBAS', pod: 'JEBEL ALI' }, ports)
eq(formatKlBlNumber(bnd.pol, bnd.pod, 0), 'KLBNDJEA000000', 'Bandar Abbas to Jebel Ali')
eq(formatKlBlNumber('UQR', 'SOH', 543), 'KLUQRSOH000543', 'the old numbers have the same shape')
eq('problem' in blLane({ pol: 'CHENNAI', pod: 'SOHAR' }, ports), true, 'a port with no code stops the BL')

// 3. the number must still match the ports when the BL is issued
eq(blNumberLaneProblem('KLSOHNSA000000', { pol: 'SOHAR', pod: 'NHAVA SHEVA' }, ports), null, 'same ports: fine')
eq(typeof blNumberLaneProblem('KLSOHNSA000000', { pol: 'SOHAR', pod: 'MUNDRA' }, ports), 'string', 'POD changed after the draft: stopped')
eq(blNumberLaneProblem('KLMTD2627000001', { pol: 'X', pod: 'Y' }, ports), null, 'an old KLMTD number is not checked')

// 4. consignee and notify
eq(consigneeBox({ consignee: 'TO ORDER' }), 'TO ORDER', 'TO ORDER text')
eq(consigneeBox({ consignee: 'To order' }), 'TO ORDER', 'To order in any case')
eq(consigneeBox({ consignee: 'ABC LLC', consigneeToOrder: true }), 'TO ORDER', 'the tick wins over a party left in the text')
eq(consigneeBox({ consignee: 'TO ORDER OF HDFC BANK', consigneeToOrder: true }), 'TO ORDER OF HDFC BANK', 'to order of a bank prints as written')
eq(consigneeBox({ consignee: 'ABC LLC\nDUBAI' }), 'ABC LLC\nDUBAI', 'a party prints as entered')
eq(notifyBox({ notifyParty: 'Same as consignee' }), 'SAME AS CONSIGNEE', 'same as consignee text')
eq(notifyBox({ notifyParty: 'XYZ', notifySameAsConsignee: true }), 'SAME AS CONSIGNEE', 'the tick wins')
eq(notifyBox({ notifyParty: 'XYZ\nMUMBAI' }), 'XYZ\nMUMBAI', 'a notify party prints as entered')

// 5. vessel legs and transhipment
const flat = { vesselName: 'Ever Ace', voyageNo: '012e' }
eq(vesselAndRoute(flat), { vessel: 'EVER ACE', voyage: '012E', transhipment: '' }, 'no legs: the booking vessel')
const legs = [{ vesselName: 'MSC A', voyageNo: 'v1', portId: 'p1' }, { vesselName: 'MSC B', voyageNo: 'v2', portId: 'p2' }]
eq(vesselAndRoute({ ...flat, vesselLegs: legs }, { p1: 'Sohar', p2: 'Jebel Ali' }), { vessel: 'MSC A', voyage: 'V1', transhipment: 'JEBEL ALI' }, 'two legs: first vessel, second leg port')
eq(vesselAndRoute({ vesselLegs: [...legs, { vesselName: 'C', voyageNo: '3', portId: 'p3' }] }, { p1: 'Sohar', p2: 'Jebel Ali', p3: 'Salalah Port' }).transhipment, 'JEBEL ALI / SALALAH', 'three legs: two places')
eq(vesselAndRoute({ vesselLegs: [legs[0], { ...legs[1], portId: null }] }, {}).transhipment, '', 'a leg without a port: left empty so issue is stopped')
eq(isTranshipped({ transhipment: 'Yes' }), true, 'the flag')
eq(isTranshipped({ vesselLegs: legs }), true, 'two legs')
eq(isTranshipped({ vesselLegs: [legs[0]] }), false, 'one leg')
eq(placeOf('SOHAR PORT'), 'SOHAR', 'place of issue drops PORT')

// 6. Kinetic's own BL (his BL KLSOHNSA000542, 21 Dec): the typed text and where it sits
const { klCargo, klMiddleLines, klBoxLines, partyBlock, wrapText, textWidth, KL_WRAP } = await import('../../src/lib/pdf/klBlCargo.ts')
const { klBlSheets, KL_MID_LINES, KL_CONT_LINES } = await import('../../src/lib/pdf/klBlLayout.ts')
const boxes = [['GLDU2315538', '0089257', 24290], ['CRSU1538527', '0089258', 22940], ['OOLU1613832', '0089256', 24490]]
const k = klCargo({
  containers: boxes.map(([n, s, w]) => ({ containerNo: n, containerType: '20GP', sealNo: s, grossWeight: String(w), noOfPkgs: '1' })),
  fleetTypes: { GLDU2315538: '20HD', CRSU1538527: '20HD', OOLU1613832: '20HD' },
  goods: 'ZAHRA BEIGE MULTIWARE BLOCK (ALL GRADE)7967/7928/7729', hsCodes: ['25151210'], freeDaysDest: 14, pod: 'NHAVA SHEVA',
})
eq(klBoxLines(k)[0], ['GLDU2315538 20HD', 'SEAL 0089257', 'GROSS WT 24290.000', 'PKG 1'], 'a container block as on BL 542')
const midL = klMiddleLines(k)
eq(midL.slice(0, 8), ['3x20\' GP CONTAINER/S', 'SAID TO CONTAIN', 'SHIPPER`S LOAD STOW, WEIGH, SEAL AND COUNT', '',
  'ZAHRA BEIGE MULTIWARE BLOCK (ALL GRADE)7967/7928/7729', '', '', 'HS CODE- 25151210'], 'the middle column as on BL 542')
eq(midL.slice(10).join(' '), '14 FREE DAYS TO DISCHARGE AT NHAVA SHEVA & THEREAFTER DEMURRAGE / DETENTION CHARGES AS PER TARIFF /PER DAY/ PER CONTAINER INCLUDING DAY OF VESSEL ARRIVAL CARRIER OR ITS AGENT IS NOT RESPONSIBLE FOR ACCIDENTAL LOSS/DAMAGE/THEFT OR NON DELIVERY OF CARGO', 'both clauses, word for word as on BL 542')
eq(midL.every((l) => textWidth(l) <= KL_WRAP.goods), true, 'no line of the middle column runs into the weight column')
const rkd = partyBlock('RKD CREATION', 'Old S. No. 1180/2/2/2/2, S. No. 5035, Street-NH 848A, Naroli, Dadra and Nagar Haveli and Daman and Diu, India. PIN-Code: 396235 GST No-26ABJFR4419A1ZF')
eq(rkd.split('\n')[0], 'RKD CREATION', 'the consignee name first')
eq(rkd.split('\n').every((l) => textWidth(l) <= KL_WRAP.party), true, 'every consignee line fits the box')
eq(partyBlock('TO ORDER', 'anything'), 'TO ORDER', 'TO ORDER takes no address')
eq(partyBlock('ABC', 'ABC, Dubai'), 'ABC\nDubai', 'the name is not printed twice')
eq(wrapText('W'.repeat(80), KL_WRAP.party).every((l) => textWidth(l) <= KL_WRAP.party), true, 'a word wider than the box is cut, never printed over the border')
const snap = { blNumber: 'KLSOHNSA000542', blType: 'Draft', printMode: 'Original', shipmentReference: 'KLNVO2627000062', consignor: 'Al Saleh Enterprise LLC',
  consignee: 'RKD CREATION', notifyAddress: 'SAME AS CONSIGNEE', deliveryAgent: '', preCarriageBy: '', portOfReceipt: 'SOHAR', oceanVessel: 'LIBRA', voyageNo: '0235',
  portOfLoading: 'SOHAR', portOfDischarge: 'NHAVA SHEVA', finalPortOfDelivery: 'NHAVA SHEVA', modeOfTransport: '', routeOrTransshipment: '', marksAndNumbers: '',
  useContainerSheet: false, containers: [], packagesAndDescription: '', grossWeightKgs: '71720.000', netWeightKgs: '64990.000', measurementM3: '',
  freightTerms: 'Collect', freightPayableAt: '', placeAndDateOfIssue: 'SOHAR', otherParticulars: '', company: {}, kl: k }
const at = (sheet, text) => sheet.texts.find((t) => t.text === text)
const [sh] = klBlSheets(snap, { label: 'DRAFT BL', originals: '' })
eq([at(sh, 'KLSOHNSA000542').x, at(sh, 'KLSOHNSA000542').y], [442.21, 800.1], 'MTD number where BL 542 has it')
eq([at(sh, 'LIBRA').x, at(sh, 'LIBRA').y, at(sh, '0235').x], [17.01, 518.4, 96.38], 'vessel and voyage, just under their labels')
eq(Math.abs(at(sh, 'COLLECT').x + textWidth('COLLECT', 7, true) / 2 - 91) < 0.05, true, 'freight terms in capitals, centred under its label')
eq([at(sh, 'GLDU2315538 20HD').y, at(sh, '3x20\' GP CONTAINER/S').y, at(sh, 'GROSS WEIGHT').y], [437, 445.5, 445.5], 'cargo block starts under its labels')
eq(Math.abs(at(sh, 'OOLU1613832 20HD').y - (437 - 10 * 8.505)) < 0.05, true, 'third container block, same spacing as BL 542')
eq([at(sh, 'GLDU2315538 20HD').bold, at(sh, 'SEAL 0089257').bold], [true, undefined], 'container number bold, details regular')
eq(at(sh, 'DRAFT BL').color, '#FF0000', 'red type label')
const many = { ...snap, kl: { ...k, boxes: Array.from({ length: 9 }, (_, i) => ({ ...k.boxes[0], no: 'BOX' + i })) } }
const ms = klBlSheets(many, { label: 'DRAFT BL', originals: '' })
eq(ms.length, 2, '9 containers run onto a second sheet (6 fit on one)')
eq(ms[1].kind, 'continuation', 'the second sheet is a continuation sheet')
eq(ms[1].texts.some((t) => t.text === 'MTD NUMBER: KLSOHNSA000542'), true, 'a continuation sheet carries the BL number')
eq(ms[1].texts.some((t) => /Saleh|LIBRA|SOHAR|COLLECT/.test(t.text)), false, 'and none of the form details again')
eq(ms[1].texts.some((t) => t.text === 'BOX6 20HD'), true, 'containers 7 to 9 are on it')
eq(ms[0].texts.some((t) => t.text === 'CONTINUED ON NEXT SHEET'), true, 'the first sheet says it continues')
eq(KL_MID_LINES, 29, '29 lines in the middle column')
eq(ms[0].texts.some((t) => t.text === 'SHEET 1 OF 2' && t.x === 17.01 && t.y === 128), true, 'sheet 1 states its number in the Sheet No. box')
eq(ms[1].texts.find((t) => t.y === 827.47 && t.x === 12)?.text, 'CONTINUATION SHEET 2 OF 2', 'the next sheet says it is a continuation')
eq(KL_CONT_LINES, 69, 'a continuation sheet holds 69 lines')
const lots = klBlSheets({ ...snap, kl: { ...k, boxes: Array.from({ length: 40 }, (_, i) => ({ ...k.boxes[0], no: 'B' + i })) } }, { label: 'X', originals: '' })
eq(lots.length, 4, '40 containers: the form with 6, then 13, 13 and 8 on continuation sheets')
eq(ms[1].texts.some((t) => t.text === 'CONTINUED FROM SHEET 1 OF BL KLSOHNSA000542' && t.bold), true, 'the continuation opens with where it follows on from')
eq(sh.texts.some((t) => t.text === 'SHEET 1 OF 1'), true, 'a one-sheet BL says SHEET 1 OF 1')

// 9. place and date of issue on one line: the place, a gap, then the date (21 Dec)
{
  const issued = klBlSheets({ ...snap, placeAndDateOfIssue: 'NHAVA SHEVA 21-12-2026' }, { label: 'X', originals: '' })[0].texts
  const place = issued.find((t) => t.text === 'NHAVA SHEVA' && t.y === 165.4)
  const date = issued.find((t) => t.text === '21-12-2026' && t.y === 165.4)
  eq(!!place && !!date, true, 'place and date print as two pieces on the same line')
  eq(place && date && date.x - place.x > 50, true, 'the date sits to the right of the place, after a gap')
  eq(klBlSheets(snap, { label: 'X', originals: '' })[0].texts.some((t) => t.text === 'SOHAR' && t.y === 165.4), true, 'a draft prints the place alone')
}

// 10. edits typed on the BL (21 Dec: shipper, consignee, notify, description, containers)
{
  eq(readBlEdits({ bl_edits: { consignee: 'TO ORDER OF HDFC BANK', junk: 1 } }), { consignee: 'TO ORDER OF HDFC BANK' }, 'only real edits are read')
  eq(readBlEdits(null), {}, 'no edits on a new BL')
  const e = applyBlEdits(snap, { consignee: 'TO ORDER OF HDFC BANK LTD', description: '1X20FT CONTAINER\n\nMARBLE BLOCKS', boxes: [{ no: 'ABCU1234567', sizeType: '20GP', seal: 'S1', gross: '', pkgs: '' }] })
  eq(e.consignee, 'TO ORDER OF HDFC BANK LTD', 'the consignee prints as typed')
  eq(e.consignor, snap.consignor, 'an untouched field still prints from the booking')
  eq(e.kl.middle, ['1X20FT CONTAINER', '', 'MARBLE BLOCKS'], 'the description prints as typed, blank lines kept')
  const t = klBlSheets(e, { label: 'X', originals: '' })[0].texts
  eq(t.some((x) => x.text === 'TO ORDER OF HDFC BANK LTD'), true, 'the edited consignee is on the BL')
  eq(t.some((x) => x.text === 'MARBLE BLOCKS' && x.bold), true, 'edited goods print bold')
  eq(t.some((x) => x.text === 'ABCU1234567 20GP' && x.bold), true, 'the edited container prints')
  eq(t.some((x) => x.text === k.boxes[0].no + ' ' + k.boxes[0].sizeType), false, 'and the booking\'s containers do not')
  eq(applyBlEdits(snap, {}), snap, 'no edits: the BL is as the booking prints it')
  const d = blEditDefaults(snap)
  eq(applyBlEdits(snap, { description: d.description }).kl.middle, klMiddleLines(k), 'saving the default text prints the same column')
}

// 11. Seaway and Express BLs (21 Dec): non-negotiable wording in the Sheet No. box, ZERO originals; Draft keeps neither
{
  const { KL_NON_NEGOTIABLE } = await import('../../src/lib/pdf/klBlLayout.ts')
  for (const type of ['Seaway', 'Express']) {
    const t = klBlSheets({ ...snap, blType: type }, { label: type.toUpperCase() + ' BL', originals: 'ZERO (0)' })[0].texts
    const box = t.filter((x) => x.x === 17.01 && x.y <= 128 && x.y >= 98)
    eq(box[0]?.text, 'SHEET 1 OF 1', type + ': the sheet number stays first')
    eq(box.slice(1).map((x) => x.text).join(' '), KL_NON_NEGOTIABLE[type], type + ': the non-negotiable wording follows it in full')
    eq(box.every((x) => x.bold && textWidth(x.text, x.size ?? 7, true) <= KL_WRAP.other), true, type + ': bold, and inside the box')
    eq(t.some((x) => x.text === 'ZERO (0)'), true, type + ': no originals')
  }
  const d = klBlSheets({ ...snap, blType: 'Draft' }, { label: 'DRAFT BL', originals: '' })[0].texts
  eq(d.some((x) => /NON-NEGOTIABLE/.test(x.text)), false, 'a Draft carries no seaway wording')
}

if (bad) { console.error(bad + ' failed'); process.exit(1) }
console.log('bl-maker: all passed')
