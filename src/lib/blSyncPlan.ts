/**
 * 18 Dec (Siddharth): "when the MBL and HBL is uploaded, check both for the correct things … any discrepancies shall be brought to our
 * attention, then if/once there are no discrepancies, please pull the data and fill in the booking details like container infos and other
 * things, cargo details etc".
 *
 * Pure (no side-effect imports), so it runs in tests. Given the last read of the HBL and of the MBL and the booking, it lists:
 *   - discrepancies: a value printed on one side that disagrees with the other (RKS details on the MBL consignee or the HBL delivery
 *     agent on an import; HBL shipper, consignee and notify against the booking's parties; HBL against MBL: vessel, voyage, ports,
 *     packages, weight, containers and each container's seal, type, packages and weights; each BL against what the booking already has);
 *   - unconfirmed: a check that could not be made because the BL value could not be read (the RKS boxes, the HBL parties, the containers);
 *   - the fill: booking fields that are empty and that the BLs give (only empty fields are filled; nothing typed is ever overwritten).
 * The booking is filled by itself only when both lists are empty. When only unconfirmed items are left, a person can check them on the
 * PDF and press "Fill anyway".
 */
import { agreedText, agreedWeight, compareHblMbl, compareWithBooking, containerAgreement, sameParty, sealOnBl, type BookingFacts } from './blCompare.ts'
import type { BlRead } from './blParse'
import { issueText, ownDetailIssues, type OwnDetails } from './blOwnDetails.ts'

/** 19 Dec: slot is the BL the issue shows beside on the Documents tab ('both' for HBL against MBL); key is the compared field. */
export interface Issue { area: string; text: string; slot?: 'HBL' | 'MBL' | 'both'; key?: string; use?: UseBl }
/**
 * 19 Dec (Siddharth: "an option to solve it"): where the BL is right and the booking is wrong, the booking field (or one container's seal)
 * the BL's value can be put on with one press (bl_use_value, SQL 1499). Offered only when the other BL does not say something else.
 */
export interface UseBl { field: string; value: string; container?: string }

/** Booking fields the BLs can fill (also the only fields the server's bl_sync_apply accepts, SQL 1370). */
export const SYNC_FIELDS = [
  'hbl_no', 'mbl_no', 'hbl_date', 'mbl_date', 'vessel_name', 'voyage_no', 'port_of_loading', 'destination', 'fpod',
  'packages', 'package_type', 'gross_weight_kg', 'net_weight_kg', 'commodity', 'hs_code', 'hbl_freight_terms', 'mbl_freight_terms', 'number_of_containers',
] as const
export type SyncField = (typeof SYNC_FIELDS)[number]
export const SYNC_LABEL: Record<SyncField, string> = {
  hbl_no: 'HBL number', mbl_no: 'MBL number', hbl_date: 'HBL date', mbl_date: 'MBL date', vessel_name: 'Vessel', voyage_no: 'Voyage',
  port_of_loading: 'Port of loading', destination: 'Port of discharge', fpod: 'Final place of delivery', packages: 'Packages', package_type: 'Kind of packages',
  gross_weight_kg: 'Gross weight (kg)', net_weight_kg: 'Net weight (kg)', commodity: 'Commodity', hs_code: 'HS code',
  hbl_freight_terms: 'HBL freight terms', mbl_freight_terms: 'MBL freight terms', number_of_containers: 'Number of containers',
}
export type BookingNow = Partial<Record<SyncField, unknown>>

/**
 * ready: nothing disagrees and everything is confirmed. finalPair: the pair is the final HBL with the final MBL (or the SI). fillable: ready, and the pair is the final HBL with the final MBL (or with the
 * SI when there is no MBL), so the booking may be filled by itself. 19 Dec (Ameya: "make it run on HBL and MBL drafts too, so it starts
 * checking those and then when it is finalised it can check it too"): drafts are checked the same way, but only finals fill the booking.
 */
export interface SyncPlan { issues: Issue[]; unconfirmed: Issue[]; patch: Partial<Record<SyncField, string | number>>; ready: boolean; fillable: boolean; finalPair: boolean }
/**
 * What the pair is. finals: whether the HBL and the MBL read are the final BLs (not drafts). against: the MBL, or the SI when the
 * booking has no MBL (19 Dec, Ameya: "when we have SI draft, that means only HBL will be uploaded, so check the HBL against the SI").
 */
export interface PlanOpts { finals?: { HBL: boolean; MBL: boolean }; against?: 'MBL' | 'SI' }

const blank = (v: unknown) => v == null || !String(v).trim()
const kg = (v: unknown): number | null => { const m = String(v ?? '').replace(/,/g, '').match(/\d+(\.\d+)?/); const n = m ? Number(m[0]) : NaN; return Number.isFinite(n) && n > 0 ? n : null }
const tight = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')

export function planBlSync(hbl: BlRead, mbl: BlRead, facts: BookingFacts, now: BookingNow, own: OwnDetails | null, opts: PlanOpts = {}): SyncPlan {
  const issues: Issue[] = []
  const unconfirmed: Issue[] = []
  const si = opts.against === 'SI'
  const word = si ? 'SI' : 'MBL'
  const finals = opts.finals ?? { HBL: true, MBL: true }

  // 0. 19 Dec (Ameya: "make sure the MBL and HBL finals have SOB dates"): a final BL with no shipped on board date
  for (const [slot, read] of [['HBL', hbl], ['MBL', mbl]] as const) {
    if (!finals[slot] || (slot === 'MBL' && si) || read.sob_date) continue
    if (read._method === 'ocr') unconfirmed.push({ area: `${slot} SOB date`, text: `no shipped on board date could be read on the scanned ${slot}; check it by eye`, slot, key: 'sob_date' })
    else issues.push({ area: `${slot} SOB date`, text: `the final ${slot} shows no shipped on board (SOB) date`, slot, key: 'sob_date' })
  }

  // 1. RKS on the MBL consignee and the HBL delivery agent, with every detail (imports)
  if (own && facts.bookingType === 'Import') {
    const boxes = [['MBL consignee', mbl.consignee_block ?? mbl.consignee, mbl], ['HBL delivery agent', hbl.delivery_agent_block ?? hbl.delivery_agent, hbl]] as const
    // against the SI only the HBL's delivery agent is ours: the SI's consignee is the customer
    for (const [area, box, read] of boxes.filter((b) => !si || b[2] === hbl)) {
      // 18 Dec: a detail printed anywhere on that BL counts as there (the box can run on beside or below where the reader stopped)
      if (!box || !String(box).trim()) {
        if (read._text && !ownDetailIssues(null, own, read._text).length) continue
        unconfirmed.push({ area, text: `could not be read, so the ${own.name} details are not confirmed`, slot: read === mbl ? 'MBL' : 'HBL', key: 'own' }); continue
      }
      // 18 Dec: the box the reader took is not ours (a neighbouring box), but our name is printed on the BL: check the whole BL
      const tk = String(box).toUpperCase().replace(/[^A-Z0-9]/g, '')
      const wk = String(read._text ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
      const useBox = tk.includes(own.nameKey) || !wk.includes(own.nameKey)
      for (const i of ownDetailIssues(useBox ? box : null, own, read._text)) issues.push({ area, text: issueText(i), slot: read === mbl ? 'MBL' : 'HBL', key: 'own' })
    }
  }

  // 2. HBL shipper, consignee and notify against the booking's parties
  const parties = [['shipper', 'Shipper', facts.shipper, hbl.shipper_block], ['consignee', 'Consignee', facts.consignee, hbl.consignee_block], ['notify_party', 'Notify party', facts.notifyParty, hbl.notify_block]] as const
  for (const [key, label, mine, box] of parties) {
    const v = hbl[key]
    if (!v) { if (mine) unconfirmed.push({ area: `HBL ${label.toLowerCase()}`, text: 'could not be read', slot: 'HBL', key }); continue }
    if (!mine) continue
    if (key === 'notify_party' && /SAME AS CONSIGNEE/i.test(v) && (/SAME AS CONSIGNEE/i.test(mine) || sameParty(mine, facts.consignee))) continue
    if (key === 'notify_party' && /SAME AS CONSIGNEE/i.test(mine) && sameParty(v, facts.consignee)) continue
    // the same name, whatever legal words follow (Siddharth: "its okay as long as the name is same")
    if (sameParty(v, mine) || (box && sameParty(box, mine))) continue
    // a scanned HBL (read by OCR): a name that does not match is a reading to check by eye, not a discrepancy (18 Dec, 0001: the scan
    // lost the consignee's first line and read the box's small print instead)
    if (hbl._method === 'ocr') { unconfirmed.push({ area: `HBL ${label.toLowerCase()}`, text: `scanned BL, read as "${v}"; check it shows "${mine}"`, slot: 'HBL', key }); continue }
    issues.push({ area: `HBL ${label.toLowerCase()}`, text: `HBL says "${v}", the booking has "${mine}"`, slot: 'HBL', key })
  }

  // 3. HBL against MBL (or against the SI)
  for (const r of compareHblMbl(hbl, mbl)) {
    if (r.status !== 'differs') continue
    issues.push({ area: `HBL against ${word}`, text: `${r.label}: HBL ${r.bl} / ${word} ${r.other}`, slot: 'both', key: r.key })
  }
  // the SI is what the HBL is made from, so its shipper, consignee and notify party are held against the HBL's
  if (si) {
    for (const [key, label] of [['shipper', 'Shipper'], ['consignee', 'Consignee'], ['notify_party', 'Notify party']] as const) {
      const a = hbl[key]; const b = mbl[key]
      if (!a || !b || sameParty(a, b)) continue
      const sac = (x: string) => /SAME AS CONSIGNEE/i.test(x)
      if (key === 'notify_party' && ((sac(a) && sac(b)) || (sac(a) && sameParty(b, mbl.consignee)) || (sac(b) && sameParty(a, hbl.consignee)))) continue
      if (hbl._method === 'ocr' || mbl._method === 'ocr') unconfirmed.push({ area: `HBL against SI`, text: `${label}: HBL read as "${a}", SI read as "${b}"; check by eye`, slot: 'both', key })
      else issues.push({ area: 'HBL against SI', text: `${label}: HBL "${a}" / SI "${b}"`, slot: 'both', key })
    }
  }
  // 19 Dec (Ameya): a BL with no container table still confirms the containers when every number on the other BL is printed on it
  const ag = containerAgreement(hbl, mbl)
  if (!hbl.containers.length && !mbl.containers.length) unconfirmed.push({ area: 'Containers', text: 'no container number could be read on either BL', slot: 'both', key: 'containers' })
  else if ((!hbl.containers.length || !mbl.containers.length) && !ag.every((a) => a.both)) unconfirmed.push({ area: 'Containers', text: `no container number could be read on the ${hbl.containers.length ? word : 'HBL'}, so they are not cross-checked`, slot: hbl.containers.length ? 'MBL' : 'HBL', key: 'containers' })

  // 4. each BL against what the booking already has (parties are checked above, on the HBL only)
  const hm = compareHblMbl(hbl, mbl)
  for (const [slot, read] of ([['HBL', hbl], ['MBL', mbl]] as const).filter(([sl]) => !(si && sl === 'MBL'))) {
    const other = slot === 'HBL' ? mbl : hbl
    for (const r of compareWithBooking(slot, read, facts)) {
      if (r.status !== 'differs' || ['shipper', 'consignee', 'notify_party'].includes(r.key)) continue
      issues.push({ area: `${slot} against the booking`, text: `${r.label}: ${slot} ${r.bl} / booking ${r.other}`, slot, key: r.key, use: blValueFor(slot, r.key, r.bl, other, hm, facts) ?? undefined })
    }
  }

  // the fill: only booking fields that are empty
  const first = (...v: (string | null | undefined)[]) => v.find((x) => x != null && String(x).trim()) ?? null
  const agreed = new Set(ag.filter((a) => a.both).map((a) => a.no))
  const want: Partial<Record<SyncField, string | number | null>> = {
    hbl_no: hbl.bl_no ?? null, mbl_no: mbl.bl_no ?? null, hbl_date: hbl.bl_date ?? null, mbl_date: mbl.bl_date ?? null,
    vessel_name: agreedText(hbl, hbl.vessel, mbl, mbl.vessel), voyage_no: agreedText(hbl, hbl.voyage, mbl, mbl.voyage),
    port_of_loading: first(hbl.pol, mbl.pol), destination: first(hbl.pod, mbl.pod), fpod: first(hbl.fpod, mbl.fpod),
    packages: first(hbl.packages, mbl.packages), package_type: first(hbl.package_type, mbl.package_type),
    gross_weight_kg: kg(agreedWeight(hbl, hbl.gross_weight_kg, mbl, mbl.gross_weight_kg)), net_weight_kg: kg(agreedWeight(hbl, hbl.net_weight_kg, mbl, mbl.net_weight_kg)),
    commodity: first(hbl.commodity, mbl.commodity), hs_code: first(hbl.hs_code, mbl.hs_code),
    hbl_freight_terms: hbl.freight_terms ?? null, mbl_freight_terms: mbl.freight_terms ?? null,
    number_of_containers: agreed.size ? String(agreed.size) : null,
  }
  // the SI is not a BL: no MBL number, date or freight terms come from it
  if (si) { want.mbl_no = null; want.mbl_date = null; want.mbl_freight_terms = null }
  const patch: SyncPlan['patch'] = {}
  for (const f of SYNC_FIELDS) {
    const v = want[f]
    if (v == null || String(v).trim() === '' || !blank(now[f])) continue
    patch[f] = typeof v === 'string' ? v.trim() : v
  }
  const ready = issues.length === 0 && unconfirmed.length === 0
  const finalPair = finals.HBL && (si || finals.MBL)
  return { issues, unconfirmed, patch, ready, fillable: ready && finalPair, finalPair }
}

/** The booking field a BL value can go on (SQL 1499 bl_use_value), when nothing on the other BL says otherwise. */
const USE_FIELD: Record<string, string> = { vessel: 'vessel_name', voyage: 'voyage_no', pol: 'port_of_loading', pod: 'destination', fpod: 'fpod', packages: 'packages', gross_weight_kg: 'gross_weight_kg', net_weight_kg: 'net_weight_kg' }
export function blValueFor(slot: 'HBL' | 'MBL', key: string, value: string | null, other: BlRead, hm: ReturnType<typeof compareHblMbl>, facts: BookingFacts): UseBl | null {
  if (!value || !String(value).trim()) return null
  if (key === 'bl_no') return { field: slot === 'HBL' ? 'hbl_no' : 'mbl_no', value }
  if (key === 'freight_terms') return { field: slot === 'HBL' ? 'hbl_freight_terms' : 'mbl_freight_terms', value }
  const seal = key.match(/^seal:(.+)$/)
  if (seal) {
    const no = tight(seal[1])
    const theirs = other.containers.find((c) => tight(c.no) === no)?.seal
    // 19 Dec: the other BL's table says another seal, unless this seal is printed anywhere on that BL too
    if (theirs && tight(theirs) !== tight(value) && !sealOnBl(other, value)) return null
    return { field: 'seal_no', value, container: seal[1] }
  }
  const field = USE_FIELD[key]
  if (!field) return null
  // the two BLs disagree on it: the booking is not changed from one of them
  if (hm.some((r) => r.key === key && r.status === 'differs')) return null
  // packages and weights held against Container info's sum are fixed in Container info, not on the booking
  const sums: Record<string, (c: BookingFacts['containers'][number]) => unknown> = { packages: (c) => c.packages, gross_weight_kg: (c) => c.gross_kg, net_weight_kg: (c) => c.net_kg }
  if (sums[key] && facts.containers.some((c) => !blank(sums[key](c)))) return null
  const v = key === 'gross_weight_kg' || key === 'net_weight_kg' ? kg(value) : key === 'packages' ? String(value).match(/\d+/)?.[0] : value
  return v == null ? null : { field, value: String(v) }
}
