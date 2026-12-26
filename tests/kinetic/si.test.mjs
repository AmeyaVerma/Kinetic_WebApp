// The customer's SI beside our BL: made-up files read in Node, and the strict comparison (lib/siRead.ts). The scan and the photo are read in the browser flow.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { linesFromItems } from '../../src/lib/blParse.ts'
import { compareSi, exact, goodsSpan, markOf, readSi, sameKey, samePort, siLine, siSum, wordsAgainst } from '../../src/lib/siRead.ts'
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
console.log(`si: ${n} checks passed`)
