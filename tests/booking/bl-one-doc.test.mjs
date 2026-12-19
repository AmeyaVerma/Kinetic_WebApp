// 19 Dec (Ameya: "even if any one hbl or mbl is there for now, just add the containers"): a booking with no read HBL and MBL pair gets
// its containers from the one document it has, or from an HBL and MBL where one or both are drafts (only containers on both, the rest
// flagged). Never overwrites, never adds a number twice. Run: node tests/booking/bl-one-doc.test.mjs
import { linesFromItems, parseBl } from '../../src/lib/blParse.ts'
import { oneDocPlan, containersOnOne } from '../../src/lib/blPair.ts'
import { decideOneDoc } from '../../supabase/functions/bl-auto-check/work.ts'

let bad = 0
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', m, '=>', JSON.stringify(a), 'expected', JSON.stringify(b)); bad++ } }
const it = (x, y, s) => ({ str: s, transform: [1, 0, 0, 1, x, y], width: s.length * 5 })
const read = (items) => parseBl(linesFromItems(items, 1)).read

const hd = read([it(40, 800, 'B/L NO: RKSHBL1'), it(40, 600, 'MSCU1234566 SEAL: ML778899 40HC 600 CARTONS 12,500.00 KGS'), it(40, 580, 'TGHU3970206 SEAL: ML112233 40HC 500 CARTONS 11.000,000 KGS')])
const md = read([it(40, 800, 'B/L NO: MEDU9'), it(40, 600, 'MSCU1234566 SEAL: ML778899 40HC 600 CARTONS 12500 KGS')])

// 1. one document: every valid number, with its table's details (weights read whatever the separators)
const one = containersOnOne(hd)
eq(one.map((b) => b.no), ['MSCU1234566', 'TGHU3970206'], 'both numbers on a lone HBL draft')
eq(one.map((b) => [b.seal, b.gross_kg]), [['ML778899', '12500'], ['ML112233', '11000']], 'seal and weight from the table')
eq(oneDocPlan({ HBL_DRAFT: hd })?.from, ['HBL_DRAFT'], 'a lone HBL draft is used')
eq(oneDocPlan({ MBL: md })?.boxes.map((b) => b.no), ['MSCU1234566'], 'a lone final MBL is used')
eq(oneDocPlan({ HBL: hd, MBL: md }), null, 'a read HBL and MBL pair is left to the pair check')
eq(oneDocPlan({ HBL: { ...hd, _scanned: true } }), null, 'a scan with no text counts as missing')

// 2. two documents, one a draft: only containers on both; the other flagged, never added
const two = oneDocPlan({ HBL_DRAFT: hd, MBL_DRAFT: md })
eq(two.from, ['HBL_DRAFT', 'MBL_DRAFT'], 'HBL draft with MBL draft')
eq(two.boxes.map((b) => b.no), ['MSCU1234566'], 'only the container on both drafts')
eq(two.flags, [{ no: 'TGHU3970206', on: 'HBL draft', missing: 'MBL draft' }], 'the one on the HBL draft only is flagged')
eq(oneDocPlan({ HBL: hd, MBL_DRAFT: md }).from, ['HBL', 'MBL_DRAFT'], 'a final HBL pairs with an MBL draft')

// 3. the server's decision: blank rows taken, nothing typed overwritten, no number added twice
const rows = [{ id: 'r1', container_no: 'MSCU1234566', size_type: '40HC', seal_no: 'TYPED1', packages: null, net_weight_kg: null, gross_weight_kg: null },
  { id: 'r2', container_no: null, size_type: '40HC', seal_no: null, packages: null, net_weight_kg: null, gross_weight_kg: null }]
const d = decideOneDoc({ HBL_DRAFT: hd }, rows)
eq(d.ops.map((o) => [o.kind, o.no, o.id ?? null]), [['update', 'MSCU1234566', 'r1'], ['update', 'TGHU3970206', 'r2']], 'existing row filled, new number takes the blank row')
eq(d.ops[0].patch.seal_no, undefined, 'a typed seal is never overwritten')
eq(d.boxes.map((b) => b.how), ['fill empty details', 'add'], 'what each write does')
eq(d.status, 'would add', 'status')
const full = [{ id: 'a', container_no: 'MSCU1234566', size_type: '40HC', seal_no: 'X', packages: '1', net_weight_kg: 1, gross_weight_kg: 1 }, { id: 'b', container_no: 'TGHU3970206', size_type: '40HC', seal_no: 'Y', packages: '1', net_weight_kg: 1, gross_weight_kg: 1 }]
eq(decideOneDoc({ HBL_DRAFT: hd }, full).status, 'nothing new', 'all already there: nothing written')
eq(decideOneDoc({}, []), null, 'no document: nothing')
const fl = decideOneDoc({ HBL_DRAFT: hd, MBL_DRAFT: md }, [])
eq(fl.detail.some((x) => x.includes('TGHU3970206 is on the HBL draft but not on the MBL draft')), true, 'the flag is in the detail')

// 4. Ameya: the document's container count must match the booking's number of containers, else nothing is added and it is reported
const ok2 = decideOneDoc({ HBL_DRAFT: hd }, [], '2')
eq([ok2.status, ok2.ops.length, ok2.countIssue], ['would add', 2, null], 'two on the draft, booking says 2: added')
const off = decideOneDoc({ HBL_DRAFT: hd }, [], '3')
eq([off.status, off.ops.length], ['count differs', 0], 'two on the draft, booking says 3: held')
eq(off.countIssue, 'the HBL draft has 2 containers, the booking says 3, so nothing was added', 'the count line')
const pair = decideOneDoc({ HBL_DRAFT: hd, MBL_DRAFT: md }, [], '1')
eq([pair.status, pair.ops.map((o) => o.no)], ['would add', ['MSCU1234566']], 'two documents: the containers on both are counted (1 = booking)')
const pair2 = decideOneDoc({ HBL_DRAFT: hd, MBL_DRAFT: md }, [], '2')
eq([pair2.status, pair2.countIssue], ['count differs', 'the HBL draft and MBL draft have 1 container in common, the booking says 2, so nothing was added'], 'two documents sharing fewer than booked: held')
// a stray number in the remarks: all numbers give 2, the container table gives 1 = booking, so only the table's is taken
const stray = read([it(40, 800, 'B/L NO: RKSHBL2'), it(40, 600, 'MSCU1234566 SEAL: ML778899 40HC 600 CARTONS 12500 KGS'), it(40, 300, 'REMARKS'), it(40, 280, 'EMPTY TO BE RETURNED, PREVIOUS UNIT TGHU3970206')])
eq(containersOnOne(stray).length >= 1, true, 'stray doc read')
const st = decideOneDoc({ HBL_DRAFT: stray }, [], '1')
eq([st.status, st.ops.map((o) => o.no)], ['would add', ['MSCU1234566']], 'only the container table number is taken when its count matches')
eq(st.detail.some((x) => x.includes('only the numbers listed with a seal, type or weight')), true, 'and it says so')
eq(decideOneDoc({ MBL: md }, [], '1 X 40HC').status, 'would add', 'a count typed with its type still reads as 1')
eq(decideOneDoc({ MBL: md }, [], null).detail.some((x) => x.includes('no number of containers')), true, 'no booked count: added and noted')

// 5. a document with no container number read (list on an attached sheet): the other is used alone, and it is noted
const empty = read([it(40, 800, 'B/L NO: RKSHBL3'), it(40, 600, 'AS PER ATTACHED LIST')])
const solo = decideOneDoc({ HBL_DRAFT: empty, MBL_DRAFT: md }, [], '1')
eq([solo.status, solo.from, solo.ops.map((o) => o.no)], ['would add', ['MBL_DRAFT'], ['MSCU1234566']], 'blank HBL draft: MBL draft used alone')
eq(solo.detail.some((x) => x.includes('no container number could be read on the HBL draft')), true, 'and it is noted')
eq(decideOneDoc({ HBL_DRAFT: empty }, [], '1').detail[0].startsWith('no container number found'), true, 'only a blank document: nothing, said so')
// 6. a typo on one draft (check digit fails): 9 in common against 10 booked is held, and the good number is flagged
const h9 = read([it(40, 800, 'B/L NO: X1'), it(40, 600, 'MSCU1234566 SEAL: ML1 20GP 1 PKGS 100 KGS'), it(40, 580, 'CSNU2254140 SEAL: ML2 20GP 1 PKGS 100 KGS')])
const m9 = read([it(40, 800, 'B/L NO: X2'), it(40, 600, 'MSCU1234566 SEAL: ML1 20GP 1 PKGS 100 KGS'), it(40, 580, 'CSGU2254140 SEAL: ML2 20GP 1 PKGS 100 KGS')])
const typo = decideOneDoc({ HBL_DRAFT: h9, MBL_DRAFT: m9 }, [], '2')
eq([typo.status, typo.flags.length], ['count differs', 1], 'a typo on one draft holds the booking and flags the number')

if (bad) { console.error(`${bad} failed`); process.exit(1) }
console.log('bl-one-doc: all passed')
