// GENERATED from src/lib/blSyncPlan.ts by scripts/bl-shared.mjs. Do not edit here.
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
import { agreedText, agreedWeight, compareHblMbl, compareHblSi, compareWithBooking, sameParty, type BookingFacts } from './blCompare.ts'
import { cleanRead, containersAnywhere, type BlRead } from './blParse.ts'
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

export interface SyncPlan {
  issues: Issue[]; unconfirmed: Issue[]; patch: Partial<Record<SyncField, string | number>>; ready: boolean
  /** To ask the line for, but nothing that stops the fill: our phone, mail, GST or PAN left off the line's MBL (kr/149). */
  notes: Issue[]
  /** The HBL looks like another shipment (`otherShipment`): nothing is taken from it, its containers neither. */
  other: boolean
}

/**
 * Is this the HBL of another shipment? Only when shipper, consignee, vessel and voyage are all on the BL and all on the booking, and all four differ (kr/149).
 * The containers printed on such a BL went into the booking before; now a person takes them.
 */
export function otherShipment(hbl: BlRead | null | undefined, facts: BookingFacts): boolean {
  if (!hbl || hbl._scanned) return false
  const rows = compareWithBooking('HBL', cleanRead(hbl), facts)
  return ['shipper', 'consignee', 'vessel', 'voyage'].every((k) => rows.find((r) => r.key === k)?.status === 'differs')
}
export const OTHER_SHIPMENT = 'This BL looks like another shipment: its shipper, consignee, vessel and voyage are all different from the booking. Nothing was taken from it.'

/** What the line can leave off its MBL without the booking having to wait for it. */
const NOTE_PARTS = ['Mobile', 'Mail', 'GST', 'PAN']

const blank = (v: unknown) => v == null || !String(v).trim()
export const kg = (v: unknown): number | null => { const m = String(v ?? '').replace(/,/g, '').match(/\d+(\.\d+)?/); const n = m ? Number(m[0]) : NaN; return Number.isFinite(n) && n > 0 ? n : null }
const tight = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')

export function planBlSync(hbl: BlRead, mbl: BlRead, facts: BookingFacts, now: BookingNow, own: OwnDetails | null): SyncPlan {
  const other = otherShipment(hbl, facts)
  hbl = cleanRead(hbl); mbl = cleanRead(mbl)
  const issues: Issue[] = []
  const unconfirmed: Issue[] = []
  const notes: Issue[] = []

  ownChecks(own, facts, [['MBL consignee', mbl.consignee_block ?? mbl.consignee, mbl, 'MBL'], ['HBL delivery agent', hbl.delivery_agent_block ?? hbl.delivery_agent, hbl, 'HBL']], issues, unconfirmed, notes)
  hblPartyChecks(hbl, facts, issues, unconfirmed)

  // 3. HBL against MBL
  for (const r of compareHblMbl(hbl, mbl)) {
    if (r.status !== 'differs') continue
    issues.push({ area: 'HBL against MBL', text: `${r.label}: HBL ${r.bl} / MBL ${r.other}`, slot: 'both', key: r.key })
  }
  if (!hbl.containers.length && !mbl.containers.length) unconfirmed.push({ area: 'Containers', text: 'no container number could be read on either BL', slot: 'both', key: 'containers' })
  else if (!hbl.containers.length || !mbl.containers.length) unconfirmed.push({ area: 'Containers', text: `no container number could be read on the ${hbl.containers.length ? 'MBL' : 'HBL'}, so they are not cross-checked`, slot: hbl.containers.length ? 'MBL' : 'HBL', key: 'containers' })

  // 4. each BL against what the booking already has (parties are checked above, on the HBL only)
  const hm = compareHblMbl(hbl, mbl)
  for (const [slot, read] of [['HBL', hbl], ['MBL', mbl]] as const) {
    const other = slot === 'HBL' ? mbl : hbl
    for (const r of compareWithBooking(slot, read, facts)) {
      if (r.status !== 'differs' || ['shipper', 'consignee', 'notify_party'].includes(r.key)) continue
      issues.push({ area: `${slot} against the booking`, text: `${r.label}: ${slot} ${r.bl} / booking ${r.other}`, slot, key: r.key, use: blValueFor(slot, r.key, r.bl, other, hm, facts) ?? undefined })
    }
  }

  // the fill: only booking fields that are empty
  const first = (...v: (string | null | undefined)[]) => v.find((x) => x != null && String(x).trim()) ?? null
  const agreed = new Set([...hbl.containers.map((c) => tight(c.no))].filter((n) => mbl.containers.some((c) => tight(c.no) === n)))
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
  const patch: SyncPlan['patch'] = {}
  for (const f of SYNC_FIELDS) {
    const v = want[f]
    if (v == null || String(v).trim() === '' || !blank(now[f])) continue
    patch[f] = typeof v === 'string' ? v.trim() : v
  }
  return { issues, unconfirmed, notes, other, patch, ready: !other && issues.length === 0 && unconfirmed.length === 0 }
}

type OwnBox = readonly [area: string, box: string | null | undefined, read: BlRead, slot: 'HBL' | 'MBL']
/** 1. RKS on the MBL consignee and the HBL delivery agent, with every detail (imports). */
function ownChecks(own: OwnDetails | null, facts: BookingFacts, boxes: OwnBox[], issues: Issue[], unconfirmed: Issue[], notes: Issue[]) {
  if (!own || facts.bookingType !== 'Import') return
  for (const [area, box, read, slot] of boxes) {
    // 18 Dec: a detail printed anywhere on that BL counts as there (the box can run on beside or below where the reader stopped)
    if (!box || !String(box).trim()) {
      if (read._text && !ownDetailIssues(null, own, read._text).length) continue
      // 22 Dec (HBL on RKSF2627000012: the "For delivery of goods please apply to:" box printed empty): a BL read as text that does not
      // carry our name anywhere is one clear discrepancy, not a list of missing parts or a reading to check
      const whole = String(read._text ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
      if (read._text && read._method !== 'ocr' && !whole.includes(own.nameKey)) { issues.push({ area, text: `${own.name} is not printed on this BL (the box is empty)`, slot, key: 'own' }); continue }
      unconfirmed.push({ area, text: `could not be read, so the ${own.name} details are not confirmed`, slot, key: 'own' }); continue
    }
    // 18 Dec: the box the reader took is not ours (a neighbouring box), but our name is printed on the BL: check the whole BL
    const tk = String(box).toUpperCase().replace(/[^A-Z0-9]/g, '')
    const wk = String(read._text ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
    const useBox = tk.includes(own.nameKey) || !wk.includes(own.nameKey)
    for (const i of ownDetailIssues(useBox ? box : null, own, read._text)) (slot === 'MBL' && i.problem === 'missing' && NOTE_PARTS.includes(i.part) ? notes : issues).push({ area, text: issueText(i), slot, key: 'own' })
  }
}

/** 2. HBL shipper, consignee and notify against the booking's parties. */
function hblPartyChecks(hbl: BlRead, facts: BookingFacts, issues: Issue[], unconfirmed: Issue[]) {
  const parties = [['shipper', 'Shipper', facts.shipper, hbl.shipper_block], ['consignee', 'Consignee', facts.consignee, hbl.consignee_block], ['notify_party', 'Notify party', facts.notifyParty, hbl.notify_block]] as const
  for (const [key, label, mine, box] of parties) {
    const v = hbl[key]
    if (!v) { if (mine) unconfirmed.push({ area: `HBL ${label.toLowerCase()}`, text: 'could not be read', slot: 'HBL', key }); continue }
    if (!mine) continue
    if (key === 'notify_party' && /SAME AS CONSIGNEE/i.test(v) && (/SAME AS CONSIGNEE/i.test(mine) || sameParty(mine, facts.consignee))) continue
    if (key === 'notify_party' && /SAME AS CONSIGNEE/i.test(mine) && sameParty(v, facts.consignee)) continue
    // the same name, whatever legal words follow (Siddharth: "its okay as long as the name is same")
    if (sameParty(v, mine) || (box && sameParty(box, mine))) continue
    // 22 Dec (HBL on RKSF2627000017: "TO ORDER OF HDFC BANK LTD." for NITCO): a BL made out to the order of a bank (LC shipment) is right
    // when the booking's consignee is the notify party on it
    if (key === 'consignee' && /\bORDER\b/i.test(v) && /\bBANK\b/i.test(`${v} ${box ?? ''}`)
        && [hbl.notify_party, hbl.notify_block].some((n) => n && (sameParty(n, mine) || sameParty(String(n).split('\n')[0], mine)))) continue
    // a scanned HBL (read by OCR): a name that does not match is a reading to check by eye, not a discrepancy (18 Dec, 0001: the scan
    // lost the consignee's first line and read the box's small print instead)
    if (hbl._method === 'ocr') { unconfirmed.push({ area: `HBL ${label.toLowerCase()}`, text: `scanned BL, read as "${v}"; check it shows "${mine}"`, slot: 'HBL', key }); continue }
    issues.push({ area: `HBL ${label.toLowerCase()}`, text: `HBL says "${v}", the booking has "${mine}"`, slot: 'HBL', key })
  }
}

/**
 * 19 Dec (Ameya: "when we have SI draft, thaat means only HBL will be uploaded, so check the HBL agaisnt the SI draft"). A booking with an
 * SI and no MBL: the RKS details on the HBL delivery agent (imports), the HBL parties against the booking, the HBL against the SI (shipper,
 * consignee, notify party, containers, each container's seal, packages and weights, total packages and weights), and the HBL against what
 * the booking already has. The fill takes the HBL's values (weights only where the SI does not say otherwise); MBL fields are never filled.
 * Containers printed on both the HBL and the SI go into Container info (blPair.ts).
 */
export function planHblSi(hbl: BlRead, si: BlRead, facts: BookingFacts, now: BookingNow, own: OwnDetails | null): SyncPlan {
  const other = otherShipment(hbl, facts)
  hbl = cleanRead(hbl); si = cleanRead(si)
  const issues: Issue[] = []
  const unconfirmed: Issue[] = []
  const notes: Issue[] = []
  ownChecks(own, facts, [['HBL delivery agent', hbl.delivery_agent_block ?? hbl.delivery_agent, hbl, 'HBL']], issues, unconfirmed, notes)
  hblPartyChecks(hbl, facts, issues, unconfirmed)

  const hs = compareHblSi(hbl, si)
  for (const r of hs) {
    if (r.status === 'differs') issues.push({ area: 'HBL against SI', text: `${r.label}: HBL ${r.bl} / SI ${r.other}`, slot: 'both', key: r.key })
    // a party the HBL prints that the SI does not (or the other way round) cannot be cross-checked
    else if (r.status !== 'match' && ['shipper', 'consignee'].includes(r.key) && (r.bl || r.other))
      unconfirmed.push({ area: 'HBL against SI', text: `${r.label} could not be read on the ${r.bl ? 'SI' : 'HBL'}, so it is not cross-checked`, slot: 'both', key: r.key })
  }
  const hn = containersAnywhere(hbl); const sn = containersAnywhere(si)
  if (!hn.length && !sn.length) unconfirmed.push({ area: 'Containers', text: 'no container number could be read on the HBL or the SI', slot: 'both', key: 'containers' })
  else if (!hn.length || !sn.length) unconfirmed.push({ area: 'Containers', text: `no container number could be read on the ${hn.length ? 'SI' : 'HBL'}, so they are not cross-checked`, slot: 'both', key: 'containers' })

  for (const r of compareWithBooking('HBL', hbl, facts)) {
    if (r.status !== 'differs' || ['shipper', 'consignee', 'notify_party'].includes(r.key)) continue
    issues.push({ area: 'HBL against the booking', text: `${r.label}: HBL ${r.bl} / booking ${r.other}`, slot: 'HBL', key: r.key })
  }

  const first = (...v: (string | null | undefined)[]) => v.find((x) => x != null && String(x).trim()) ?? null
  const agreed = hn.filter((n) => sn.includes(n))
  const want: Partial<Record<SyncField, string | number | null>> = {
    hbl_no: hbl.bl_no ?? null, hbl_date: hbl.bl_date ?? null, vessel_name: hbl.vessel ?? null, voyage_no: hbl.voyage ?? null,
    port_of_loading: first(hbl.pol, si.pol), destination: first(hbl.pod, si.pod), fpod: first(hbl.fpod, si.fpod),
    packages: first(hbl.packages, si.packages), package_type: first(hbl.package_type, si.package_type),
    gross_weight_kg: kg(agreedWeight(hbl, hbl.gross_weight_kg, si, si.gross_weight_kg)), net_weight_kg: kg(agreedWeight(hbl, hbl.net_weight_kg, si, si.net_weight_kg)),
    commodity: first(hbl.commodity, si.commodity), hs_code: first(hbl.hs_code, si.hs_code), hbl_freight_terms: hbl.freight_terms ?? null,
    number_of_containers: agreed.length ? String(agreed.length) : null,
  }
  const patch: SyncPlan['patch'] = {}
  for (const f of SYNC_FIELDS) {
    const v = want[f]
    if (v == null || String(v).trim() === '' || !blank(now[f])) continue
    patch[f] = typeof v === 'string' ? v.trim() : v
  }
  return { issues, unconfirmed, notes, other, patch, ready: !other && issues.length === 0 && unconfirmed.length === 0 }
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
    if (theirs && tight(theirs) !== tight(value)) return null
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
