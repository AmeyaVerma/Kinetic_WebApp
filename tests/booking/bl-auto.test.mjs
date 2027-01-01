// 19 Dec (Ameya): the RKS BL checker runs on its own every 20 seconds (server), adds containers found anywhere on both BLs, and checks the
// HBL against the SI draft when the booking has an SI and no MBL.
// Run: node tests/booking/bl-auto.test.mjs
import { readFileSync } from 'node:fs'
import { linesFromItems, parseBl, containersAnywhere } from '../../src/lib/blParse.ts'
import { compareHblSi } from '../../src/lib/blCompare.ts'
import { containersOnBoth, containerFillOps, ctypeCode, oneDocOnly, oneDocText } from '../../src/lib/blPair.ts'
import { decide, decideOneDoc } from '../../supabase/functions/bl-auto-check/work.ts'
import { planHblSi, planBlSync } from '../../src/lib/blSyncPlan.ts'
import { RKS_DETAILS } from '../../src/lib/blOwnDetails.ts'

let bad = 0
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', m, '=>', JSON.stringify(a), 'expected', JSON.stringify(b)); bad++ } }
const it = (x, y, s) => ({ str: s, transform: [1, 0, 0, 1, x, y], width: s.length * 5 })
const read = (items) => parseBl(linesFromItems(items, 1)).read

// 1. containers anywhere: the table and any other line; only valid check digits
const a = read([
  it(40, 800, 'B/L NO: RKSHBL1'),
  it(40, 600, 'MSCU1234566 SEAL: ML778899 40HC 600 CARTONS 12,500.00 KGS'),
  it(40, 500, 'ALSO STUFFED: TGHU3970206 AS PER ATTACHED LIST'),
  it(40, 480, 'REF ABCU1234567 IS NOT A CONTAINER'),
])
eq(containersAnywhere(a).sort(), ['MSCU1234566', 'TGHU3970206'], 'numbers from the table and from a remark; a bad check digit is left out')
eq(containersAnywhere({ containers: [], _text: 'MSBU 199359 5 and TCNU7654328' }).sort(), ['MSBU1993595', 'TCNU7654328'], 'spaced number in the text')
eq(containersAnywhere(null), [], 'nothing read')

// 2. on both: the number on both documents; details only where both tables agree
const h = read([it(40, 800, 'B/L NO: RKSHBL1'), it(40, 600, 'MSCU1234566 SEAL: ML778899 40HC 600 CARTONS 12,500.00 KGS'), it(40, 588, 'TGHU3970206 SEAL: PSA45538 20GP 400 CARTONS 8,000 KGS'), it(40, 560, 'NOTE: CAIU1234509 RETURNED EMPTY')])
const m = read([it(40, 800, 'B/L NO: MEDU1'), it(40, 600, 'MSCU1234566 SEAL: ML778899 40HC 600 CARTONS 12,500.00 KGS'), it(40, 588, 'TGHU3970206 SEAL: PSA99999 20GP 400 CARTONS 8,000 KGS'), it(40, 560, 'LIST: CAIU1234509'), it(40, 540, 'FCIU5566773 SEAL: X1234567')])
const on = containersOnBoth(h, m)
eq(on.both.map((b) => b.no).sort(), ['CAIU1234509', 'MSCU1234566', 'TGHU3970206'], 'three numbers printed on both')
eq(on.onlySecond, ['FCIU5566773'], 'a number on the MBL only is not added')
const tg = on.both.find((b) => b.no === 'TGHU3970206')
eq([tg.seal, tg.left.map((d) => d.field)], [null, ['seal']], 'seal printed differently: left empty and reported')
eq(tg.packages, '400', 'packages both agree on are kept')
const ms = on.both.find((b) => b.no === 'MSCU1234566')
eq([ms.seal, ms.type, ms.gross_kg], ['ML778899', '40HC', '12500'], 'details both agree on')
// 19 Dec (Ameya: "containers on both bls only, if a container is just on one bl Flag it")
eq(oneDocOnly(on, 'MBL'), [{ no: 'FCIU5566773', on: 'MBL', missing: 'HBL' }], 'one-BL-only container is flagged with where it is and where it is missing')
eq(oneDocText(oneDocOnly(on, 'MBL')[0], false), 'FCIU5566773 is on the MBL but not on the HBL, so it was not added to Container info', 'flag wording')
eq(oneDocOnly(containersOnBoth(m, h), 'SI'), [{ no: 'FCIU5566773', on: 'HBL', missing: 'SI' }], 'on the HBL only, against an SI')
{
  const d = decide(h, m, 'MBL', { id: 'x', tenant_id: 't', ref: 'R', booking_type: 'Export' }, [])
  eq(d.ops.some((o) => o.no === 'FCIU5566773'), false, 'server: a one-BL-only container is never written')
  eq(d.detail.includes('Container on one document only: FCIU5566773 is on the MBL but not on the HBL, so it was not added to Container info'), true, 'server: the flag is recorded on the booking check')
  const d2 = decide(h, m, 'MBL', { id: 'x', tenant_id: 't', ref: 'R', booking_type: 'Export' }, [{ id: 'r', container_no: 'FCIU5566773', size_type: null, seal_no: null, packages: null, net_weight_kg: null, gross_weight_kg: null }])
  eq(d2.detail.some((x) => x.includes('FCIU5566773') && x.includes('already in Container info')), true, 'server: flagged also when it is already in Container info')
  eq(d2.ops.some((o) => o.no === 'FCIU5566773'), false, 'server: its row is left alone')
}
const ca = on.both.find((b) => b.no === 'CAIU1234509')
eq([ca.seal, ca.type, ca.left], [null, null, []], 'a number in the text of both: the number alone')

// 3. what to write: existing row gets only empty details; a blank row of the same type is used; then a new row
const rows = [
  { id: 'r1', container_no: 'MSCU1234566', size_type: '40HC', seal_no: 'TYPED1', packages: null, net_weight_kg: null, gross_weight_kg: null },
  { id: 'r2', container_no: null, size_type: '20GP', seal_no: null, packages: null, net_weight_kg: null, gross_weight_kg: null },
]
const ops = containerFillOps(rows, on.both)
eq(ops.find((o) => o.no === 'MSCU1234566'), { kind: 'update', id: 'r1', no: 'MSCU1234566', patch: { packages: '600', gross_weight_kg: 12500 } }, 'typed seal kept, empty details filled')
eq(ops.find((o) => o.no === 'TGHU3970206'), { kind: 'update', id: 'r2', no: 'TGHU3970206', patch: { container_no: 'TGHU3970206', packages: '400', gross_weight_kg: 8000 } }, 'blank 20GP row takes the 20GP container')
eq(ops.find((o) => o.no === 'CAIU1234509'), { kind: 'insert', no: 'CAIU1234509', fill: { container_no: 'CAIU1234509' } }, 'no blank row left: a new row')
eq(containerFillOps([{ id: 'r1', container_no: 'MSCU1234566', size_type: '40HC', seal_no: 'ML778899', packages: '600', net_weight_kg: null, gross_weight_kg: 12500 }], [ms]), [], 'nothing new to write')
eq(containerFillOps([{ id: 'r9', container_no: 'TBAZ9000001', size_type: null, seal_no: null, packages: null, net_weight_kg: null, gross_weight_kg: null }], [ca])[0].id, 'r9', 'a stand-in number counts as a blank row')
eq(ctypeCode("40'HC"), '40HC', 'type code')

// 4. HBL against the SI
const party = (sh, co, no) => [it(40, 800, 'SHIPPER'), it(40, 788, sh), it(40, 760, 'CONSIGNEE'), it(40, 748, co), it(40, 720, 'NOTIFY PARTY'), it(40, 708, no)]
const hbl = read([...party('ACME EXPORTS PVT LTD', 'BRIGHT IMPORTS LLP', 'SAME AS CONSIGNEE'), it(320, 800, 'B/L NO: RKSHBL7'),
  it(40, 600, 'MSCU1234566 SEAL: ML778899 40HC 600 CARTONS 12,500.00 KGS'), it(40, 550, 'TOTAL 600 PACKAGES  GROSS WEIGHT 12,500.00 KGS')])
const si = read([...party('Acme Exports Private Limited', 'Bright Imports LLP', 'SAME AS CONSIGNEE'), it(320, 800, 'SHIPPING INSTRUCTION'),
  it(40, 600, 'MSCU1234566 SEAL: ML778899 40HC 600 CARTONS 12500 KGS'), it(40, 550, 'TOTAL 600 PACKAGES  GROSS WEIGHT 12500 KGS')])
const rowsSi = compareHblSi(hbl, si)
eq(rowsSi.filter((r) => r.status === 'differs'), [], 'HBL and SI agree')
eq(rowsSi.find((r) => r.key === 'containers').status, 'match', 'containers match')
const facts = { shipper: 'Acme Exports Pvt Ltd', consignee: 'Bright Imports LLP', notifyParty: 'Same as consignee', bookingType: 'Export', containers: [] }
const ok = planHblSi(hbl, si, facts, {}, RKS_DETAILS)
eq([ok.issues, ok.unconfirmed], [[], []], 'clean HBL against SI')
eq(ok.ready, true, 'ready to fill')
eq(ok.patch.hbl_no, 'RKSHBL7', 'fills the HBL number')
eq(ok.patch.mbl_no, undefined, 'never fills MBL fields from an SI')
eq(ok.patch.number_of_containers, '1', 'number of containers on both')

const siSeal = read([...party('ACME EXPORTS PVT LTD', 'BRIGHT IMPORTS LLP', 'SAME AS CONSIGNEE'), it(40, 600, 'MSCU1234566 SEAL: ML000111 40HC 600 CARTONS 12500 KGS'), it(40, 588, 'TCNU7654328 SEAL: K1 20GP 10 CARTONS 100 KGS'), it(40, 550, 'TOTAL 610 PACKAGES  GROSS WEIGHT 12600 KGS')])
const bad1 = planHblSi(hbl, siSeal, facts, {}, RKS_DETAILS)
const txt = bad1.issues.map((i) => `${i.area}: ${i.text}`)
eq(txt.some((t) => /HBL against SI: MSCU1234566: HBL seal ML778899 \/ SI seal ML000111/.test(t)), true, 'seal difference listed')
eq(txt.some((t) => /HBL against SI: Containers/.test(t)), true, 'container on the SI only listed')
eq(txt.some((t) => /HBL against SI: Packages/.test(t)), true, 'packages difference listed')
eq(bad1.ready, false, 'not filled')
// a weight printed nowhere on the other document differs (one printed anywhere on it counts as the same, as for HBL against MBL)
const siW = read([...party('ACME EXPORTS PVT LTD', 'BRIGHT IMPORTS LLP', 'SAME AS CONSIGNEE'), it(40, 600, 'MSCU1234566 SEAL: ML778899 40HC 600 CARTONS'), it(40, 550, 'TOTAL 600 PACKAGES  GROSS WEIGHT 15000 KGS')])
eq(compareHblSi(hbl, siW).find((r) => r.key === 'gross_weight_kg').status, 'differs', 'weight difference listed')

const siOther = read([...party('ACME EXPORTS PVT LTD', 'ZENITH TRADERS', 'SAME AS CONSIGNEE'), it(40, 600, 'MSCU1234566 SEAL: ML778899 40HC 600 CARTONS 12500 KGS')])
eq(planHblSi(hbl, siOther, facts, {}, RKS_DETAILS).issues.some((i) => i.area === 'HBL against SI' && /Consignee/.test(i.text)), true, 'consignee difference listed')
eq(planHblSi(hbl, { containers: [] }, facts, {}, RKS_DETAILS).unconfirmed.some((i) => i.area === 'Containers'), true, 'SI with no container numbers: not confirmed')

// 5. the HBL against MBL plan is unchanged (shared helpers)
eq(planBlSync(h, m, { bookingType: 'Export', containers: [] }, {}, RKS_DETAILS).issues.some((i) => i.area === 'HBL against MBL'), true, 'HBL/MBL seal difference still listed')

// 6. the server's copy of the pure reader is the same as the app's (npm run bl:shared copies it)
for (const f of ['blParse', 'blCompare', 'blSyncPlan', 'blOwnDetails', 'blPair', 'blTeach', 'blExtras']) {
  const app = readFileSync(new URL(`../../src/lib/${f}.ts`, import.meta.url), 'utf8')
  let srv = ''
  try { srv = readFileSync(new URL(`../../supabase/functions/_shared/bl/${f}.ts`, import.meta.url), 'utf8') } catch { /* missing */ }
  eq(srv.replace(/^\/\/ GENERATED.*\n/, '').replace(/from '(\.\/[A-Za-z]+)'/g, "from '$1.ts'"), app.replace(/from '(\.\/[A-Za-z]+)'/g, "from '$1.ts'"), `server copy of ${f}.ts is up to date (run: node scripts/bl-shared.mjs)`)
}

// kr/149 (A13): the server takes no container from the BL of another shipment, with a second BL or alone
{
  const d1 = (x, y) => it(x, y[0], y[1])
  const hh = { ...read([d1(40, [800, 'B/L NO: RKSHBL1']), d1(40, [600, 'MSCU1234566 SEAL: ML778899 40HC 600 CARTONS 12,500.00 KGS'])]), shipper: 'ACME EXPORTS', consignee: 'BRIGHT IMPORTS LLP', vessel: 'MSC ANNA', voyage: '412W' }
  const ship = { id: 'x', tenant_id: 't', ref: 'R', booking_type: 'Export', shipper: 'Zenith Metals', consignee: 'Coral Foods', vessel_name: 'EVER GOLDEN', voyage_no: '099E' }
  const a1 = decide(hh, hh, 'MBL', ship, []), a2 = decideOneDoc({ HBL: hh }, [], 1, ship)
  eq([a1.ops.length, Object.keys(a1.patch).length, a1.status], [0, 0, 'discrepancies'], 'two BLs of another shipment: nothing taken')
  eq([a2.ops.length, a2.status], [0, 'nothing new'], 'one BL of another shipment: nothing taken')
  const same = { ...ship, vessel_name: 'MSC ANNA' }
  eq([decide(hh, hh, 'MBL', same, []).ops.length, decideOneDoc({ HBL: hh }, [], 1, same).ops.length], [1, 1], 'the vessel fits: taken as before')
}

if (bad) { console.error(`${bad} failed`); process.exit(1) }
console.log('bl-auto ok')
