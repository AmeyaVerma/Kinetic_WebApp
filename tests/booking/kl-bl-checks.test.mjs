// The Kinetic BL maker's own sums and its reading of rows pasted from Excel. Run: node tests/booking/kl-bl-checks.test.mjs
import { boxProblems, boxTotals, mergeBoxes, numOf, packagesInText, parseBoxes, weightProblems, withPackages } from '../../src/lib/pdf/klBlChecks.ts'
import { applyBlEdits, asDraft, blEditDefaults, readBlEdits } from '../../src/lib/pdf/klBlEdits.ts'
import { klCargo } from '../../src/lib/pdf/klBlCargo.ts'

let bad = 0, n = 0
const eq = (a, b, m) => { n++; if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', m, '=>', JSON.stringify(a), 'expected', JSON.stringify(b)); bad++ } }
const box = (no, sizeType, seal, gross, pkgs) => ({ no, sizeType, seal, gross, pkgs })
const three = [box('KLNU4100017', '40HC', 'KL204511', '25120.000', '420'), box('KLNU4100022', '40HC', 'KL204512', '25080.000', '420'), box('KLNU4100038', '40HC', 'KL204513', '25140.000', '420')]

// sums
eq(boxTotals(three), { count: 3, gross: 75340, pkgs: 1260 }, 'three containers')
eq(boxTotals([box('A', '', '', '', '')]), { count: 1, gross: null, pkgs: null }, 'no figures: nothing to compare')
eq(numOf('75,340.000 KGS'), 75340, 'a weight with commas and KGS'); eq(numOf('abc'), null, 'not a number'); eq(numOf(''), null, 'empty')

// what does not agree (the mockup: 76.000 on the BL, 75,340.000 in the containers)
const goods = "3X40'HC CONTAINERS\n1,260 PACKAGES\nSAID TO CONTAIN:"
eq(weightProblems('76.000', '', goods, three), [{ what: 'gross', text: 'Containers add up to 75,340.000', use: 75340 }], 'gross differs')
eq(weightProblems('75,340.000', '74,250.000', goods, three), [], 'all agree')
eq(weightProblems('75,340.000', '80,000.000', goods, three).map((x) => x.what), ['net'], 'net more than gross')
eq(weightProblems('75,340.000', '', goods.replace('1,260', '1,200'), three), [{ what: 'packages', text: 'The goods say 1,200, the containers add up to 1,260', use: 1260 }], 'packages differ')
eq(weightProblems('', '', '', three)[0].use, 75340, 'no gross typed: the sum is offered')
eq(weightProblems('500', '', '', [box('A', '', '', '', '')]), [], 'containers without weights: nothing to compare')
eq(packagesInText(goods), 1260, 'the count is found, not the 3X40'); eq(packagesInText('MARBLE BLOCKS'), null, 'no count')
eq(withPackages(goods.replace('1,260', '12'), 1260), goods, 'one press puts the sum in')

// containers
eq(boxProblems([...three, box('KLNU4100017', '40HC', 'X', '', ''), box('ABCU1', '', '', '', '')]).rows, ['This container is here twice', null, null, 'This container is here twice', 'No type, no seal'], 'twice, and incomplete')

// Excel
const t = (rows) => rows.map((r) => r.join('\t')).join('\n')
eq(parseBoxes(t([['Container No', 'Size/Type', 'Seal No', 'Gross Weight', 'Packages'], ['KLNU 410001-7', "40' HC", 'kl204511', '25,120', '420']])), [three[0]], 'with a heading row')
eq(parseBoxes(t([['Sr', 'Packages', 'Net weight', 'Gross weight', 'Seal', 'Container'], ['1', '420', '24000', '25120', 'KL204511', 'KLNU4100017']])), [{ ...three[0], sizeType: '' }], 'columns in another order; net is not taken as gross')
eq(parseBoxes(t([['KLNU4100017', '40HC', 'KL204511', '25120', '420'], ['KLNU4100022', '40HC', 'KL204512', '25080', '420']])), three.slice(0, 2), 'no heading row')
eq(parseBoxes(t([['1', 'KLNU4100017', '204511', '420', '25120.500']])), [box('KLNU4100017', '', '204511', '25120.500', '420')].map((b) => b), 'a serial number in front, a seal of digits, packages before the weight')
eq(parseBoxes('KLNU4100017\nKLNU4100022').map((b) => b.no), ['KLNU4100017', 'KLNU4100022'], 'only numbers')
eq(parseBoxes('KLNU4100017 40HC KL204511 25120 420'), [three[0]], 'spaces, from an email')
eq(parseBoxes('KLNU4100017,40HC,KL204511,"25120",420'.replaceAll('"', '')), [three[0]], 'commas')
eq(parseBoxes(''), [], 'nothing')
eq(parseBoxes(t([['Container', 'Gross'], ['KLNU4100017', '25120'], ['Total', '25120']])).length, 1, 'the total row is left out')
eq(mergeBoxes([box('KLNU4100017', '', '', '', ''), box('', '', '', '', '')], three.slice(0, 2)), three.slice(0, 2), 'a listed number is filled in, a new one added, the empty row goes')

// on the BL
const kl = klCargo({ containers: [], goods: 'ALUMINIUM INGOTS' })
const snap = { blType: 'Draft', consignor: 'A', consignee: 'B', notifyAddress: 'C', oceanVessel: 'LUK', voyageNo: 'LUK623', portOfLoading: 'SOHAR', portOfDischarge: 'JEBEL ALI', portOfReceipt: '', finalPortOfDelivery: '', preCarriageBy: '', routeOrTransshipment: '', deliveryAgent: '',
  marksAndNumbers: '', containers: [], packagesAndDescription: '', grossWeightKgs: '76.000', netWeightKgs: '70000.000', measurementM3: '', placeAndDateOfIssue: 'SOHAR', shippedOnBoardDate: '', kl }
const typed = applyBlEdits(snap, { boxes: three, shippedOnBoard: '2026-12-24', grossWeight: '75,340.000', vesselVoyage: 'MSC A/B / 012E' })
eq(typed.kl.header, ['3x40FT HC CONTAINER/S'], 'containers typed on the BL: the count line follows')
eq(typed.containers.map((c) => [c.containerNo, c.size, c.type, c.grossRaw]), three.map((b) => [b.no, '40 FT', 'HC', Number(b.gross)]), 'and so does the attach sheet')
{ // the fleet calls the boxes HD, the booking GP: one taken off, the count stays GP; a type typed here counts as typed
  const nos = ['KLNU4100017', 'KLNU4100022', 'KLNU4100038'], own = klCargo({ containers: nos.map((no) => ({ containerNo: no, containerType: '20GP' })), fleetTypes: Object.fromEntries(nos.map((no) => [no, '20HD'])), goods: 'X' })
  const b = { ...snap, kl: own, containers: nos.map((no) => ({ containerNo: no, size: '20 FT', type: 'GP', netWeight: '', netRaw: 0, soc: 'N' })) }
  eq([own.header, applyBlEdits(b, { boxes: own.boxes.slice(0, 2) }).kl.header], [['3x20FT GP CONTAINER/S'], ['2x20FT GP CONTAINER/S']], 'one container off the BL: the count line keeps the type of the booking')
  eq(applyBlEdits(b, { boxes: [own.boxes[0], { ...own.boxes[1], sizeType: '40HC' }] }).kl.header, ['1x20FT GP CONTAINER/S', '1x40FT HC CONTAINER/S'], 'a type changed here counts as it was typed') }
eq(typed.marksAndNumbers.split('\n').length, 3, 'so the BL counts as having containers')
eq([typed.shippedOnBoardDate, typed.placeAndDateOfIssue], ['24-12-2026', 'SOHAR'], 'a draft prints the place alone')
eq(applyBlEdits({ ...snap, placeAndDateOfIssue: 'SOHAR 25-12-2026' }, { shippedOnBoard: '2026-12-24' }).placeAndDateOfIssue, 'SOHAR 24-12-2026', 'issued: the date of issue is the on board date')
const orig = { ...snap, blType: 'Original' }
eq(applyBlEdits(orig, { shippedOnBoard: '2026-12-24' }).placeAndDateOfIssue, 'SOHAR 24-12-2026', 'not issued yet, not a Draft: the on board date typed here is the date of issue')
eq(applyBlEdits({ ...orig, placeAndDateOfIssue: 'SOHAR 25-12-2026' }, { shippedOnBoard: '2026-12-24', portOfLoading: 'MUNDRA' }).placeAndDateOfIssue, 'MUNDRA 24-12-2026', 'the port typed here is the place')
eq(applyBlEdits({ ...orig, placeAndDateOfIssue: 'SOHAR 25-12-2026' }, { shippedOnBoard: '' }).placeAndDateOfIssue, 'SOHAR', 'the date taken away: the place alone')
eq([asDraft({ ...orig, placeAndDateOfIssue: 'SOHAR 25-12-2026' }).placeAndDateOfIssue, asDraft(orig).placeAndDateOfIssue], ['SOHAR', 'SOHAR'], 'printed as a Draft: the place alone')
eq([applyBlEdits(snap, { vesselVoyage: 'MSC LUK / 012E' }).oceanVessel, applyBlEdits(snap, { vesselVoyage: 'MSC LUK / 012E' }).voyageNo], ['MSC LUK', '012E'], 'vessel and voyage')
eq(typed.grossWeightKgs, '75,340.000', 'the weight as typed')
eq(blEditDefaults(typed).shippedOnBoard, '2026-12-24', 'the date box reads it back')
eq(readBlEdits({ bl_edits: { grossWeight: '1', bad: 'x', boxes: [{ no: 'A', extra: 1 }] }, bl_edits_by: {} }), { grossWeight: '1', boxes: [box('A', '', '', '', '')] }, 'only what may be typed is read')
eq(applyBlEdits(snap, {}), snap, 'nothing typed: the BL as the booking prints it')

console.log(bad ? `kl-bl-checks: ${bad} of ${n} FAILED` : `kl-bl-checks: all ${n} passed`)
process.exit(bad ? 1 : 0)
