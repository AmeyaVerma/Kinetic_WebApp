// The customer's SI beside our BL: made-up files read in Node, and the strict comparison (lib/siRead.ts). The scan and the photo are read in the browser flow.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { linesFromItems } from '../../src/lib/blParse.ts'
import { compareSi, exact, fillFromSi, goodsSpan, markOf, readSi, sameKey, samePort, sameText, siLine, siSum, wordsAgainst } from '../../src/lib/siRead.ts'
import { blockLines } from '../../src/lib/siFile.ts'
import { shownChanges } from '../../src/lib/blShown.ts'
let n = 0; const t = (name, f) => { f(); n++; if (process.env.V) console.log('ok', name) }
const DIR = new URL('./si/', import.meta.url).pathname

// ---- our BL
const no = ['SMPU4100015', 'SMPU4100083', 'SMPU4100150']
const boxes = no.map((x, i) => ({ no: x, sizeType: '40HC', seal: `SL20451${1 + i}`, gross: '25113.333', pkgs: '420' }))
const V = { consignor: 'SAMPLE EXPORTS PVT LTD\n12 SAMPLE ROAD, MUMBAI 400001\nINDIA', consignee: 'SAMPLE TRADING FZE\nWAREHOUSE 7, SAMPLE FREE ZONE\nDUBAI, UAE', notifyAddress: 'SAMPLE TRADING FZE\nDUBAI, UAE', vesselVoyage: 'LUK / LUK623', portOfLoading: 'SOHAR', portOfDischarge: 'JEBEL ALI', finalPort: 'JEBEL ALI',
  description: '1,260 PACKAGES\nSAID TO CONTAIN\nSHIPPER`S LOAD STOW, WEIGH, SEAL AND COUNT\n\nSAMPLE COTTON FABRICS\n\nHS CODE- 520811\n\n14 FREE DAYS TO DISCHARGE AT JEBEL ALI & THEREAFTER\nCHARGES AS PER TARIFF', grossWeight: '75,340.000', netWeight: '74,250.000', measurement: '198.5' }
const bl = (over = {}, more = {}) => ({ val: (k) => ({ ...V, ...over }[k] ?? ''), boxes, blType: 'Original', freightTerms: 'PREPAID', ...more })
const by = (l, k) => l.find((i) => i.key === k)
const states = (l) => Object.fromEntries(l.map((i) => [i.key, i.state]))

// ---- the PDF, by the PDF's own text
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(DIR + 'si_sample.pdf')), verbosity: 0 }).promise
const pdf = linesFromItems((await (await doc.getPage(1)).getTextContent()).items, 1)
const WANT = { shipper: 'same', consignee: 'differs', notify: 'same', vessel: 'same', pol: 'same', pod: 'same', 'box:SMPU4100083': 'differs', packages: 'same', goods: 'same', hs: 'same', gross: 'differs', net: 'same', measurement: 'same', freight: 'same', type: 'same' }
const read = readSi(pdf), cmp = compareSi(read, bl())
t('PDF: every box is found, three differ', () => assert.deepEqual(states(cmp), WANT))
t('the seal that differs is said on both sides', () => assert.deepEqual([by(cmp, 'box:SMPU4100083').si, by(cmp, 'box:SMPU4100083').bl], ['seal SL204577', 'seal SL204512']))
t('the line for step 4 and for the Admin', () => assert.equal(siLine(siSum(cmp, 'b', [])), '3 differences with the SI: Consignee, Container SMPU4100083, Gross weight.'))

// ---- Word and Excel: what siFile makes of them, given as blocks (the unzipping needs a browser)
const form = (rows) => readSi(blockLines([{ t: 'table', rows }, { t: 'p', text: '' }, { t: 'table', rows: [['Container No', 'Seal No', 'Type', 'Packages', 'Gross Weight (KGS)', 'Measurement (CBM)'], ...no.map((x, i) => [x, i === 1 ? 'SL204577' : `SL20451${1 + i}`, '40HC', '420', '25113.333', '66.167'])] }]))
const SI = [['Shipper', 'SAMPLE EXPORTS PRIVATE LIMITED\n12, Sample Road, Mumbai 400001\nIndia'], ['Consignee', 'SAMPLE TRADING FZE\nWAREHOUSE 9, SAMPLE FREE ZONE\nDUBAI, UAE'], ['Notify Party', 'SAMPLE TRADING FZE\nDUBAI, UAE'], ['Vessel / Voyage', 'LUK / LUK623'], ['Port of Loading', 'SOHAR'], ['Port of Discharge', 'JEBEL ALI'], ['Freight', 'Prepaid'], ['BL Type', 'Original'],
  ['Description of Goods', '1,260 PACKAGES\nSAMPLE COTTON FABRICS\nHS CODE: 5208.11'], ['Gross Weight', '75,430.000 KGS'], ['Net Weight', '74,250.000 KGS'], ['Measurement', '198.500 CBM']]
t('Word form, heading left and text right', () => assert.deepEqual(states(compareSi(form(SI), bl())), WANT))
t('Excel form, the address over several rows', () => assert.deepEqual(states(compareSi(form(SI.flatMap(([k, v]) => v.split('\n').map((l, i) => [i ? '' : `${k}:`, l]))), bl())), WANT))

// ---- the same form saved as PDF: the text stands beside its heading. None of the three parties is guessed.
const sheet = (rows) => rows.map(([y, ...c]) => ({ y: -100 - y, cells: c.map(([x, text]) => ({ x, text })), text: c.map((k) => k[1]).join('  ') }))
const PARTY3 = ['shipper', 'consignee', 'notify'], unread = (rows) => { const l = compareSi(readSi(sheet(rows)), bl()); assert.deepEqual(PARTY3.map((k) => [by(l, k).state, by(l, k).use]), PARTY3.map(() => ['unread', undefined])) }
const S3 = ['SAMPLE EXPORTS PVT LTD', '12 SAMPLE ROAD, MUMBAI 400001', 'INDIA'], C3 = ['OTHER TRADING LLC', 'WAREHOUSE 9, SAMPLE QUARTER', 'DUBAI, UAE']
t('PDF form, heading left at the first line', () => unread([[0, [40, 'Shipper'], [180, S3[0]]], [12, [180, S3[1]]], [24, [180, S3[2]]], [40, [40, 'Consignee'], [180, C3[0]]], [52, [180, C3[1]]], [64, [180, C3[2]]], [80, [40, 'Notify'], [180, C3[0]]], [92, [40, 'Party'], [180, C3[1]]], [110, [40, 'Port of Loading'], [180, 'SOHAR']]]))
t('PDF form, heading left in the middle of its box', () => unread([[0, [180, S3[0]]], [12, [40, 'Shipper:'], [180, S3[1]]], [24, [180, S3[2]]], [40, [180, C3[0]]], [52, [40, 'Consignee:'], [180, C3[1]]], [64, [180, C3[2]]], [80, [180, C3[0]]], [92, [40, 'Notify Party:'], [180, C3[1]]], [104, [180, C3[2]]], [120, [40, 'Port of Loading:'], [180, 'SOHAR']]]))
t('PDF, heading above and another box beside it, is read as before', () => { const r = readSi(sheet([[0, [40, 'Shipper'], [320, 'KINETIC LINE']], [12, [40, S3[0]]], [24, [40, S3[1]]], [50, [40, 'Consignee'], [320, 'Booking No']], [62, [40, C3[0]], [320, 'KL1']], [74, [40, C3[1]]], [100, [40, 'Notify Party']], [112, [40, C3[0]]], [140, [40, 'Port of Loading']], [152, [40, 'SOHAR']]])); assert.deepEqual([r.shipper, r.consignee, r.notify], [S3.slice(0, 2).join('\n'), C3.slice(0, 2).join('\n'), C3[0]]) })

// ---- what is a difference
t('capitals, spaces, commas and legal short forms are none', () => { for (const [a, b] of [['Sample  Exports Private Limited', 'SAMPLE EXPORTS PVT. LTD.'], ['A & B CO.', 'A AND B COMPANY'], ['X L.L.C.', 'X LLC'], ['1,260', '1260'], ['MUMBAI 400 001', 'MUMBAI,400001']]) assert.equal(sameKey(a), sameKey(b), a) })
t('a changed digit always is', () => { for (const [a, b] of [['PLOT 12', 'PLOT 13'], ['12/3', '123'], ['1.5', '15'], ['PIN 400001', 'PIN 400010'], ['SAMPLE A', 'SAMPLE B']]) assert.notEqual(sameKey(a), sameKey(b), a) })
t('a port with its country is the same port, another place is not', () => { assert.ok(samePort('JEBEL ALI, UAE', 'JEBEL ALI')); assert.ok(samePort('SOHAR', 'Sohar (Oman)')); assert.ok(!samePort('JEBEL ALI', 'JEBEL')); assert.ok(!samePort('NHAVA SHEVA', 'MUNDRA')); assert.ok(!samePort('PORT KLANG', 'PORT KLANG WEST')) })
t('a weight that reads two ways is not read', () => { assert.equal(exact('26.100 KGS'), null); assert.equal(exact('26.100 MT'), 26100); assert.equal(exact('26,100.500 KGS'), 26100.5); assert.equal(exact('26100.500'), 26100.5); assert.equal(exact('198.500', true), 198.5) })
t('what was not read is never the same', () => { const l = compareSi({ ...read, shipper: null, gross: null, boxes: [] }, bl()); assert.deepEqual([by(l, 'shipper').state, by(l, 'gross').state, by(l, 'boxes').state], ['unread', 'unread', 'unread']); assert.match(siLine(siSum(l, 'b', [])), /Could not be read, please look: Shipper, Containers and seals, Gross weight\./) })
t('an SI nothing was read of', () => assert.equal(siLine(siSum(compareSi(readSi([]), bl()), 'b', [])), 'The SI could not be read. Compare it by eye.'))
t('a seal that was not read keeps its container from being called the same', () => assert.equal(by(compareSi({ ...read, boxes: read.boxes.map((b, i) => ({ ...b, seal: i ? b.seal : null })) }, bl()), 'box:SMPU4100015').state, 'unread'))
t('a mistyped container number is not read', () => assert.equal(by(compareSi({ ...read, boxes: [...read.boxes, { no: 'SMPU4100019', seal: null, type: null, pkgs: null, gross: null, valid: false }] }, bl()), 'box:SMPU4100019').state, 'unread'))
t('a container on one side only', () => { const l = compareSi({ ...read, boxes: read.boxes.slice(0, 2) }, bl()); assert.deepEqual([by(l, 'box:SMPU4100150').state, by(l, 'box:SMPU4100150').use], ['differs', undefined]); const m = compareSi(read, bl({}, { boxes: boxes.slice(0, 2) })); assert.equal(by(m, 'box:SMPU4100150').use.boxes.length, 3) })
t('vessel only when the SI has one', () => assert.equal(by(compareSi({ ...read, vessel: null, voyage: null }, bl()), 'vessel'), undefined))
t('same as consignee', () => { const l = compareSi({ ...read, notify: 'SAME AS CONSIGNEE' }, bl({ notifyAddress: V.consignee })); assert.equal(by(l, 'notify').state, 'same') })
t('freight terms are changed on the booking, never from here', () => { const i = by(compareSi({ ...read, freight: 'COLLECT' }, bl()), 'freight'); assert.deepEqual([i.state, i.booking, i.use], ['differs', true, undefined]) })
t('two readings of one seal that disagree are no reading', () => { const l = (y, ...c) => ({ y: -9200 - y, cells: c.map(([x, text]) => ({ x, text })), text: c.map((k) => k[1]).join('  ') }); assert.equal(readSi([l(0, [30, 'Container No'], [130, 'Seal No']), l(10, [30, no[0]], [130, 'SL204511']), l(20, [30, 'SEAL SL999999'])]).boxes[0].seal, null) })

// ---- one press puts one box on the BL and nothing else
t('Use the SI: gross weight', () => assert.deepEqual(by(cmp, 'gross').use, { text: 'grossWeight', value: '75,430.000' }))
t('Use the SI: one seal, the other containers untouched', () => { const b = by(cmp, 'box:SMPU4100083').use.boxes; assert.deepEqual(b.map((x) => x.seal), ['SL204511', 'SL204577', 'SL204513']); assert.equal(b[0], boxes[0]) })
t('Use the SI: goods keep the count, the clause and the HS code', () => { const u = by(compareSi({ ...read, goods: 'SAMPLE SILK\nIN ROLLS' }, bl()), 'goods').use; assert.equal(u.value, V.description.replace('SAMPLE COTTON FABRICS', 'SAMPLE SILK\nIN ROLLS')) })
t('Use the SI: HS code only', () => assert.equal(by(compareSi({ ...read, hs: ['630210'] }, bl()), 'hs').use.value, V.description.replace('520811', '630210')))
t('taking it over leaves nothing to say', () => { const u = by(cmp, 'gross').use, l = compareSi(read, bl({ [u.text]: u.value, consignee: by(cmp, 'consignee').use.value }, { boxes: by(cmp, 'box:SMPU4100083').use.boxes })); assert.deepEqual(new Set(l.map((i) => i.state)), new Set(['same'])) })
t('the words that differ stand out', () => { assert.deepEqual(wordsAgainst('WAREHOUSE 9, DUBAI', 'Warehouse 7, Dubai').map((w) => w.other), [false, true, false]) })
t('the goods in the goods column', () => assert.deepEqual(goodsSpan(V.description.split('\n')), [4, 5]))

// ---- Correct as it is
t('it counts while both sides say what they said, and comes back when one changes', () => {
  const g = by(cmp, 'gross'), m = [{ bl_id: 'b', box: 'gross', si: g.si, bl: g.bl, word: 'as weighed', by: 'X', at: '' }]
  assert.ok(markOf(g, 'b', m)); assert.equal(markOf(g, 'other', m), undefined); assert.equal(siSum(cmp, 'b', m).open.length, 2)
  assert.equal(siSum(compareSi(read, bl({ grossWeight: '75,341.000' })), 'b', m).open.length, 3); assert.equal(siSum(compareSi({ ...read, gross: '75431' }, bl()), 'b', m).open.length, 3)
})

// ---- what changed since it was last sent
t('only what changed, old and new', () => assert.deepEqual(shownChanges({ grossWeight: '1', consignee: 'A  B', 'box:X1': 'seal 1', blType: 'Original' }, { grossWeight: '2', consignee: 'A B', 'box:X2': 'seal 1', blType: 'Original' }),
  [{ what: 'Gross weight', was: '1', now: '2' }, { what: 'Container X2', was: null, now: 'seal 1' }, { what: 'Container X1', was: 'seal 1', now: null }]))
// ---- nothing that differs, and nothing that was not read, is called the same
const F = { Shipper: V.consignor, Consignee: V.consignee, 'Notify Party': V.notifyAddress, 'Vessel / Voyage': 'LUK / LUK623', 'Port of Loading': 'SOHAR', 'Port of Discharge': 'JEBEL ALI', Freight: 'PREPAID', 'BL Type': 'ORIGINAL', 'Description of Goods': '1,260 PACKAGES\nSAMPLE COTTON FABRICS\nHS CODE: 520811', 'Gross Weight': '75,340.000 KGS', 'Net Weight': '74,250.000 KGS', Measurement: '198.500 CBM' }
const HEADS = ['Container No', 'Seal No', 'Type', 'Packages', 'Gross Weight (KGS)'], ROWS = boxes.map((b) => [b.no, b.seal, b.sizeType, b.pkgs, b.gross])
const nasty = (over = {}, cell = null, more = [], heads = HEADS) => { const l = compareSi(readSi(blockLines([{ t: 'table', rows: Object.entries({ ...F, ...over }).filter(([, v]) => v !== null) }, { t: 'p', text: '' }, { t: 'table', rows: [heads, ...ROWS.map((r, i) => r.map((c, j) => (cell && i === 1 && j === cell[0] ? cell[1] : c)))] }, ...more])), bl()), s = siSum(l, 'x', []); return { d: s.open.map((i) => i.key), u: s.unread.map((i) => i.key), l } }
const G = (t) => ({ 'Description of Goods': `1,260 PACKAGES\nSAMPLE COTTON FABRICS\n${t}` }), HSL = 'HS CODE: 520811'
for (const [name, args, d, u] of [
  ['the same SI', [], [], []],
  ['one digit of a container', [{}, [0, 'SMPU4100084']], ['box:SMPU4100083'], ['box:SMPU4100084']],
  ['one digit of a seal', [{}, [1, 'SL204521']], ['box:SMPU4100083'], []],
  ['a second seal', [{}, [1, 'SL204512 / CUS9911']], ['box:SMPU4100083'], []],
  ['one gram of a container', [{}, [4, '25113.334']], ['box:SMPU4100083'], []],
  ['a container weight that reads two ways', [{}, [4, '25.113']], [], ['box:SMPU4100083']],
  ['a count with a letter in it', [{}, [3, '42O']], [], ['box:SMPU4100083']],
  ['consignee and notify party swapped', [{ Consignee: V.notifyAddress, 'Notify Party': V.consignee }], ['consignee', 'notify'], []],
  ['gross and net swapped', [{ 'Gross Weight': '74,250.000 KGS', 'Net Weight': '75,340.000 KGS' }], ['gross', 'net'], []],
  ['a gross weight that reads two ways: not the net in its place', [{ 'Gross Weight': '75.340 KGS' }], [], ['gross']],
  ['two gross weights in one box', [{ 'Gross Weight': '75,340.000 / 75,430.000 KGS' }], [], ['gross']],
  ['pallets, not packages', [{ 'Description of Goods': F['Description of Goods'].replace('PACKAGES', 'PALLETS') }], ['packages'], []],
  ['another number of free days', [G(`${HSL}\n21 FREE DAYS AT DESTINATION`)], ['freedays'], []],
  ['the same free days in other words', [G(`${HSL}\n14 DAYS FREE TIME`)], [], []],
  ['a line after the HS code', [G(`${HSL}\nSB NO 1234567`)], ['goods'], []],
  ['a second count', [G(`TOTAL 55 ROLLS\n${HSL}`)], ['goods'], []],
  ['a second HS code on a line of its own', [G(`${HSL}\n630210`)], ['hs'], []],
  ['an HS code cut short', [G('HS CODE: 520811, 5209')], [], ['hs']],
  ['marks', [{ 'Marks and Numbers': 'LOT 5' }], ['marks'], []], ['no marks', [{ 'Marks and Numbers': 'N/M' }], [], []],
  ['a short last line of an address', [{ Shipper: `${V.consignor}\nB2` }], ['shipper'], []],
  ['a name in other letters', [{ Shipper: `\u0634\u0631\u0643\u0629\n${V.consignor}` }], ['shipper'], []],
  ['an address of 18 lines, not the first 16', [{ Shipper: `${V.consignor}\n${Array.from({ length: 15 }, (_, i) => `SAMPLE LINE ${i + 1}`).join('\n')}` }], ['shipper'], []],
  ['VGM is no gross weight', [{}, null, [], [...HEADS.slice(0, 4), 'VGM (KGS)']], [], []],
]) t(name, () => { const x = nasty(...args); assert.deepEqual([x.d, x.u], [d, u], `${name}: ${JSON.stringify([x.d, x.u])}`) })
t('the tail of a long address is there', () => { const x = nasty({ Shipper: Array.from({ length: 18 }, (_, i) => `SAMPLE LINE ${i + 1}`).join('\n') }); assert.match(by(x.l, 'shipper').si, /LINE 18$/) })
t('without a voyage only the ship is called the same', () => assert.equal(by(nasty({ 'Vessel / Voyage': null, Vessel: 'LUK' }).l, 'vessel').name, 'Vessel'))
t('figures cut in another way are another number', () => { assert.ok(sameText('MUMBAI 400 001', 'MUMBAI 400001')); assert.ok(!sameText('PLOT 1 23', 'PLOT 12 3')); assert.ok(!sameText('1, 23', '123')); assert.ok(!sameText('198,5', '1985')); assert.ok(!sameText('\u0634\u0631\u0643\u0629', '\u0627\u0644\u0646\u0648\u0631')); assert.ok(sameText('X (P) LTD', 'X PRIVATE LIMITED')) })
t('text on a second page is for a person, containers there are read', () => {
  const line = (page, y, ...c) => ({ y: y - page * 10000, cells: c.map(([x, text]) => ({ x, text })), text: c.map((k) => k[1]).join('  ') }), one = [line(1, 700, [40, 'SHIPPER']), line(1, 688, [40, 'SAMPLE EXPORTS PVT LTD'])]
  assert.deepEqual(readSi([...one, line(2, 700, [40, 'SAMPLE SILK SCARVES 200 PCS, INVOICE 9988'])]).missed, ['Page 2'])
  assert.equal(readSi([...one, line(2, 700, [40, 'Container No'], [130, 'Seal No']), line(2, 688, [40, no[0]], [130, 'SL204511'])]).missed, undefined)
  assert.equal(compareSi(readSi(one, ['Page 9']), bl()).at(-1).name, 'Page 9 of the SI')
})
t('Use the SI after such a line: the count, the codes and our clauses stay', () => { const u = by(nasty(G(`${HSL}\nSB NO 1234567`)).l, 'goods').use, again = compareSi(readSi(blockLines([{ t: 'table', rows: Object.entries({ ...F, ...G(`${HSL}\nSB NO 1234567`) }) }])), bl({ description: u.value })); assert.deepEqual([by(again, 'goods').state, by(again, 'hs').state, by(again, 'packages').state], ['same', 'same', 'same']); assert.match(u.value, /14 FREE DAYS TO DISCHARGE/) })
t('Use the SI: marks, kind of package and free days, each alone', () => {
  const a = nasty({ 'Marks and Numbers': 'LOT 5', 'Description of Goods': `1,260 PALLETS\nSAMPLE COTTON FABRICS\n${HSL}\n21 FREE DAYS` }).l
  assert.equal(by(a, 'packages').use.value, V.description.replace('PACKAGES', 'PALLETS')); assert.equal(by(a, 'freedays').use.value, V.description.replace('14 FREE', '21 FREE')); assert.equal(by(a, 'marks').use.value, V.description.replace('SAMPLE COTTON FABRICS\n', 'SAMPLE COTTON FABRICS\nLOT 5\n'))
})
// ---- the whole SI at once (30 Dec): the customer's details go in, what is ours stays word for word
{
  const OURS = "3x40' HC CONTAINER/S\nSAID TO CONTAIN\nSHIPPER`S LOAD STOW, WEIGH, SEAL AND COUNT\n\nGENERAL CARGO\n\n\nHS CODE- 111111\n\n\n14 FREE DAYS TO DISCHARGE AT JEBEL ALI & THEREAFTER DEMURRAGE\nCARRIER OR ITS AGENT IS NOT RESPONSIBLE FOR ACCIDENTAL LOSS/DAMAGE/THEFT OR NON DELIVERY OF CARGO"
  const fresh = () => ({ ...bl({ consignor: 'OLD SHIPPER', consignee: '', notifyAddress: '', vesselVoyage: 'OTHER SHIP / 1', portOfDischarge: 'MUNDRA', description: OURS, grossWeight: '', netWeight: '', measurement: '' }, { boxes: boxes.map((b) => ({ ...b, seal: '', gross: '', pkgs: '' })), freightTerms: 'COLLECT', blType: 'Draft' }) })
  const x = fillFromSi({ ...read, goods: 'SAMPLE SILK\nIN ROLLS', freeDays: '21', marks: 'LOT 5' }, fresh())
  t('fill: every detail of the customer, in one press', () => { assert.deepEqual(x.rows.map((r) => r.key), ['shipper', 'consignee', 'notify', 'packages', 'goods', 'marks', 'hs', 'gross', 'net', 'measurement', 'boxes']); assert.equal(x.texts.consignor, read.shipper); assert.equal(x.texts.grossWeight, '75,430.000') })
  t('fill: the goods column keeps our lines word for word', () => assert.equal(x.texts.description, OURS.replace('GENERAL CARGO', '1,260 PACKAGES\nSAMPLE SILK\nIN ROLLS\nLOT 5').replace('111111', read.hs[0])))
  t('fill: ship, ports, free days, freight terms and BL type are never touched', () => { for (const k of ['vesselVoyage', 'portOfLoading', 'portOfDischarge', 'finalPort', 'portOfReceipt', 'shippedOnBoard', 'deliveryAgent']) assert.equal(x.texts[k], undefined, k) })
  t('fill: empty seals, weights and packages of the containers', () => { assert.deepEqual(x.boxes.map((b) => [b.no, b.sizeType, b.seal, Number(b.gross), b.pkgs]), read.boxes.map((b) => [b.no, '40HC', b.seal, Number(b.gross), b.pkgs])) })
  t('fill: a seal that differs and a container only on the SI are left for a person', () => { const y = fillFromSi(read, bl({}, { boxes: boxes.slice(0, 2) })); assert.equal(y.boxes, null); assert.deepEqual(y.rows.map((r) => r.key), ['consignee', 'gross']) })
  t('fill: what is not ticked stays, and a second time there is nothing to do', () => { assert.deepEqual(fillFromSi(read, bl(), new Set(['gross'])).rows.map((r) => r.key), ['consignee']); const y = fillFromSi(read, bl()); assert.equal(fillFromSi(read, bl(y.texts)).rows.length, 0) })
  t('fill: a box that could not be read is not emptied', () => { const y = fillFromSi({ ...read, shipper: null, goods: null, hs: [] }, fresh()); assert.equal(y.texts.consignor, undefined); assert.match(y.texts.description, /GENERAL CARGO[\s\S]*HS CODE- 111111/) })
}
console.log(`si: ${n} checks passed`)
