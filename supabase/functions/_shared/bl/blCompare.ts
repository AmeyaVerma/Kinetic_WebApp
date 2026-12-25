// GENERATED from src/lib/blCompare.ts by scripts/bl-shared.mjs. Do not edit here.
/**
 * Final decisions (15 Dec), HBL and MBL reader: the pure comparison behind the "BL check" card on the Documents tab. No imports with side
 * effects, so it runs in tests. It compares, field by field and live (so a later change on the booking shows at once):
 *   - each BL (the last read of the HBL and of the MBL) with the booking and its Container info;
 *   - the HBL with the MBL (vessel, voyage, ports, packages, weights, containers, seals);
 *   - the Admin's BL check rules (Settings > Documents > BL check rules, table bl_check_rules, SQL 1140), with built-in defaults when the
 *     table is not there yet.
 * Every row says match, differs, could not read (the BL value is missing) or not on booking (nothing to compare with).
 * containerAgreement() says, per container, whether the HBL and MBL agree, which is what fills Container info by itself.
 */
import type { BlContainer, BlField, BlRead } from './blParse.ts'
import { blNumbers, containersAnywhere, weightNum } from './blParse.ts'

export type RowStatus = 'match' | 'differs' | 'could not read' | 'not on booking'
export interface CompareRow { key: string; label: string; bl: string | null; other: string | null; status: RowStatus }

export interface BookingFacts {
  hblNo?: string | null; mblNo?: string | null; shipper?: string | null; consignee?: string | null; notifyParty?: string | null
  vessel?: string | null; voyage?: string | null; pol?: string | null; pod?: string | null; fpod?: string | null
  packages?: string | null; grossKg?: string | number | null; netKg?: string | number | null; freightTerms?: { HBL?: string | null; MBL?: string | null }
  bookingType?: 'Import' | 'Export' | null
  containers: { no: string | null; seal?: string | null; packages?: string | null; gross_kg?: number | string | null; net_kg?: number | string | null; type?: string | null }[]
}

export type RuleKind = 'party_contains' | 'matches_booking' | 'containers_match' | 'seals_match' | 'hbl_mbl_agree'
export interface BlRule {
  id?: string; label: string; kind: RuleKind
  /** which BL the rule reads: HBL, MBL or both */
  applies_to: 'HBL' | 'MBL' | 'both'
  /** Import, Export or any booking */
  booking_type: 'Import' | 'Export' | 'any'
  /** the BL field a party rule reads (delivery_agent, origin_agent, consignee, shipper, notify_party) */
  field?: BlField | null
  /** the text a party_contains rule looks for, such as "RKS GLOBAL" */
  value?: string | null
  active: boolean
  sort?: number
}
export interface RuleResult { rule: BlRule; slot: 'HBL' | 'MBL' | 'HBL and MBL'; status: 'passes' | 'fails' | 'could not read'; detail: string }

/** The presets Siddharth named (15 Dec), used when the rules table is missing or empty. SQL 1140 seeds the same rows. */
export const DEFAULT_RULES: BlRule[] = [
  { label: 'RKS Global Logistics is the delivery agent on import HBLs', kind: 'party_contains', applies_to: 'HBL', booking_type: 'Import', field: 'delivery_agent', value: 'RKS GLOBAL', active: true, sort: 10 },
  { label: 'RKS Global Logistics is the origin agent on export HBLs', kind: 'party_contains', applies_to: 'HBL', booking_type: 'Export', field: 'origin_agent', value: 'RKS GLOBAL', active: true, sort: 20 },
  { label: 'Consignee matches the booking', kind: 'matches_booking', applies_to: 'HBL', booking_type: 'any', field: 'consignee', value: null, active: true, sort: 30 },
  { label: 'Notify party matches the booking', kind: 'matches_booking', applies_to: 'HBL', booking_type: 'any', field: 'notify_party', value: null, active: true, sort: 40 },
  { label: 'Shipper matches the booking', kind: 'matches_booking', applies_to: 'HBL', booking_type: 'any', field: 'shipper', value: null, active: true, sort: 50 },
  { label: 'Container numbers match Container info', kind: 'containers_match', applies_to: 'both', booking_type: 'any', field: null, value: null, active: true, sort: 60 },
  { label: 'Seal numbers match Container info', kind: 'seals_match', applies_to: 'both', booking_type: 'any', field: null, value: null, active: true, sort: 70 },
  { label: 'HBL and MBL agree (vessel, ports, containers, seals, packages, weights)', kind: 'hbl_mbl_agree', applies_to: 'both', booking_type: 'any', field: null, value: null, active: true, sort: 80 },
  { label: 'RKS Global Logistics is the consignee on import MBLs', kind: 'party_contains', applies_to: 'MBL', booking_type: 'Import', field: 'consignee', value: 'RKS GLOBAL', active: true, sort: 90 },
]

/**
 * Sweep 18 Dec: the default rules name RKS Global as the agent and consignee. Another company (Kinetic, Fedrex) with no
 * rules of its own would have every BL fail those three; it gets the rules that name no company until it adds its own.
 */
export function defaultRulesFor(kind: string | null | undefined): BlRule[] {
  if (kind === 'rks') return DEFAULT_RULES
  const plain = DEFAULT_RULES.filter((r) => !(r.kind === 'party_contains' && r.value === 'RKS GLOBAL'))
  return kind === 'kinetic' ? [...plain, ...KINETIC_NAME_RULES].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)) : plain
}

/**
 * 18 Dec tidy-up (Kinetic only): the same company-name rules RKS has, naming Kinetic. The three RKS ones have a Kinetic twin and are on;
 * Kinetic as shipper on export MBLs and as notify party on import MBLs are listed but off, for an Admin to switch on in Settings once
 * Kinetic's own BLs show they always hold. Used only when Kinetic has no rules of its own in bl_check_rules.
 */
export const KINETIC_NAME_RULES: BlRule[] = [
  { label: 'Kinetic is the delivery agent on import HBLs', kind: 'party_contains', applies_to: 'HBL', booking_type: 'Import', field: 'delivery_agent', value: 'KINETIC', active: true, sort: 10 },
  { label: 'Kinetic is the origin agent on export HBLs', kind: 'party_contains', applies_to: 'HBL', booking_type: 'Export', field: 'origin_agent', value: 'KINETIC', active: true, sort: 20 },
  { label: 'Kinetic is the consignee on import MBLs', kind: 'party_contains', applies_to: 'MBL', booking_type: 'Import', field: 'consignee', value: 'KINETIC', active: true, sort: 90 },
  { label: 'Kinetic is the shipper on export MBLs', kind: 'party_contains', applies_to: 'MBL', booking_type: 'Export', field: 'shipper', value: 'KINETIC', active: false, sort: 92 },
  { label: 'Kinetic is the notify party on import MBLs', kind: 'party_contains', applies_to: 'MBL', booking_type: 'Import', field: 'notify_party', value: 'KINETIC', active: false, sort: 94 },
]

const STOP = /\b(M S|MS|PVT|PRIVATE|LTD|LIMITED|LLC|CO|COMPANY|THE|AND|INC|CORP|CORPORATION|PORT|OF|INDIA|LLP|GMBH|SA|BV|PTE)\b/g
const norm = (v: unknown): string => String(v ?? '').toUpperCase().replace(/[^A-Z0-9 ]+/g, ' ').replace(STOP, ' ').replace(/\s+/g, ' ').trim()
const tight = (v: unknown): string => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, '')
const numOf = (v: unknown): number | null => (v == null || typeof v === 'boolean' ? null : weightNum(v as string | number))
const blank = (v: unknown) => !String(v ?? '').trim()

/** Same after normalising, one inside the other, or 60% of the shorter one's words in the other (the server's _bl_near). */
export function near(a: unknown, b: unknown): boolean {
  const x = norm(a); const y = norm(b)
  if (!x || !y) return false
  if (x === y || x.includes(y) || y.includes(x)) return true
  const xs = x.split(' '); const ys = new Set(y.split(' '))
  const hit = xs.filter((w) => ys.has(w)).length
  return hit / Math.min(xs.length, ys.size) >= 0.6
}
/**
 * 18 Dec (Siddharth: "if the consignee is NSPC MERMER in hbl and in another its NSPC MERMER etc etc, its okay as long as the name is
 * same, full name isnt as important for now"): a party is the same when its name is, whatever legal words follow ("NSPC MERMER ITHALAT
 * IHRACAT TICARET VE SANAYI LIMITED" and "NSPC MERMER"). The name is the first two words left after the legal and trade words (one word
 * when only one is left, of 4 letters or more); a one-letter slip in a word of 5 letters or more still matches ("SANATA" / "SANTA").
 */
const LEGAL = /\b(TO ORDER OF|TO ORDER|ORDER OF|TO THE ORDER OF|M S|MS|PVT|PRIVATE|LTD|LIMITED|LIMI|LLC|CO|COMPANY|THE|AND|VE|INC|CORP|CORPORATION|LLP|GMBH|SA|AS|BV|PTE|ITH|IHR|ITHALAT|IHRACAT|TIC|TICARET|SAN|SANAYI|STI|SIRKETI|ANONIM|IC|DIS|DIS TIC)\b/g
// Turkish letters and OCR's "!" / "|" for I ("SANAY!" is SANAYI) are folded before the words are compared
const TR: Record<string, string> = { 'İ': 'I', 'Ş': 'S', 'Ç': 'C', 'Ğ': 'G', 'Ö': 'O', 'Ü': 'U', '!': 'I', '|': 'I' }
const partyWords = (v: unknown): string[] => String(v ?? '').toUpperCase().split('\n')[0].replace(/[İŞÇĞÖÜ!|]/g, (c) => TR[c] ?? c).replace(/[^A-Z0-9 ]+/g, ' ').replace(LEGAL, ' ').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
const oneSlip = (a: string, b: string): boolean => {
  if (a === b) return true
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false
  let i = 0; let j = 0; let off = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue }
    if (++off > 1) return false
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++ }
  }
  return off + (a.length - i) + (b.length - j) <= 1
}
export function sameParty(a: unknown, b: unknown): boolean {
  if (near(a, b)) return true
  const x = partyWords(a); const y = partyWords(b)
  const n = Math.min(2, x.length, y.length)
  if (!n || (n === 1 && Math.min(x[0].length, y[0].length) < 4)) return false
  // 18 Dec: a name printed with its first word as an initial ("D. INSAAT" for DAVUT INSAAT) matches, as long as another word of 4+
  // letters matches in full (one slip allowed)
  const initial = (a: string, b: string) => (a.length === 1 && b.startsWith(a)) || (b.length === 1 && a.startsWith(b))
  let full = 0
  for (let k = 0; k < n; k++) {
    if (oneSlip(x[k], y[k])) { if (Math.min(x[k].length, y[k].length) >= 4) full++; continue }
    if (!initial(x[k], y[k])) return false
  }
  return full > 0 || n === Math.min(x.length, y.length) && x.slice(0, n).every((w, k) => w === y[k])
}
/**
 * 18 Dec: a vessel or voyage printed on that BL (as whole words). When the reader took a neighbouring box for one BL's vessel, the
 * other BL's vessel printed on it shows the two agree.
 */
export function printedOn(r: BlRead | null | undefined, v: unknown, min = 3): boolean {
  const t = String(v ?? '').toUpperCase().replace(/\s+/g, ' ').trim()
  if (tight(t).length < min || !r?._text) return false
  const esc = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s*')
  return new RegExp(`(^|[^A-Z0-9])${esc}($|[^A-Z0-9])`).test(r._text.toUpperCase())
}
/** The value both BLs carry: when the reads differ, the one printed on the other BL too. */
export function agreedText(h: BlRead, hv: string | null | undefined, m: BlRead, mv: string | null | undefined): string | null {
  const s = (v: unknown) => (blank(v) ? null : String(v))
  if (s(hv) && s(mv) && tight(hv) !== tight(mv)) {
    if (printedOn(h, mv) && !printedOn(m, hv)) return s(mv)
    if (printedOn(m, hv) && !printedOn(h, mv)) return s(hv)
  }
  return s(hv) ?? s(mv)
}
/**
 * 22 Dec: a voyage as OCR reads it: "I1S645R" for IS645R (a look-alike printed twice), "1S645R" or "IS64SR" (a look-alike for the
 * letter or digit). Only look-alike slips count: IS645R and IS647E (another voyage) still differ.
 */
export function sameVoyage(a: unknown, b: unknown): boolean {
  const A = tight(a); const B = tight(b)
  if (!A || !B) return false
  if (A === B) return true
  const look = (c: string) => ({ '0': 'O', Q: 'O', D: 'O', '1': 'I', L: 'I', '5': 'S', '8': 'B', '2': 'Z', '6': 'G' } as Record<string, string>)[c] ?? c
  const f = (v: string) => [...v].map(look).join('')
  if (f(A) === f(B)) return true
  if (Math.abs(A.length - B.length) !== 1 || Math.min(A.length, B.length) < 4) return false
  const [lo, sh] = A.length > B.length ? [A, B] : [B, A]
  for (let i = 0; i < lo.length; i++) {
    const nb = (i > 0 && look(lo[i - 1]) === look(lo[i])) || (i + 1 < lo.length && look(lo[i + 1]) === look(lo[i]))
    if (nb && f(lo.slice(0, i) + lo.slice(i + 1)) === f(sh)) return true
  }
  return false
}
/** A port name: the first word that names the place ("NHAVA SHEVA, INDIA" and "Nhava Sheva (INNSA)"), or the UN code. */
export function samePort(a: unknown, b: unknown): boolean {
  if (near(a, b)) return true
  // a UN/LOCODE in brackets, "Nhava Sheva (INNSA)", or a value that is only the code
  const code = (v: unknown): string[] => { const t = String(v ?? '').toUpperCase().trim(); return /^[A-Z]{2}[A-Z0-9]{3}$/.test(t) ? [t] : [...t.matchAll(/\(([A-Z]{2}[A-Z0-9]{3})\)/g)].map((m) => m[1]) }
  const ca: string[] = code(a); const cb: string[] = code(b)
  if (ca.some((c) => cb.includes(c))) return true
  const first = (v: unknown) => norm(v).split(' ').find((w) => w.length >= 4) ?? ''
  const fa = first(a); const fb = first(b)
  return !!fa && !!fb && (norm(b).includes(fa) || norm(a).includes(fb))
}
const weightClose = (a: number, b: number) => Math.abs(a - b) <= Math.max(1, Math.max(a, b) * 0.005)
/**
 * 18 Dec (Siddharth: "check the whole bl to make sure the weight isnt there, if its there and you still come to me with a discrepancy,
 * i will be very mad"): a weight counts as on the BL when it is printed anywhere on it, in any reading of its separators, not only in
 * the box the reader took it from. Weights under 100 kg are not looked up this way (too many other numbers of that size on a BL).
 */
const numsCache = new WeakMap<BlRead, number[]>()
function numsOf(r: BlRead | null | undefined): number[] {
  if (!r) return []
  let n = numsCache.get(r)
  if (!n) { n = r._nums ?? blNumbers(r._text ?? ''); numsCache.set(r, n) }
  return n
}
/**
 * 18 Dec (GNW HBL on RKSF2627000007: "ANTALYA" and "NHAVA SHEVA,INDIA" printed with no POL / POD heading): a port the reader could not
 * tie to its box counts as read when its name is printed on that BL. Returns the other side's port in that case, else null.
 */
export function portOnBl(r: BlRead | null | undefined, v: unknown): string | null {
  const name = tight(String(v ?? '').split(',')[0])
  return name.length >= 4 && tight(r?._text ?? '').includes(name) ? String(v) : null
}
export function weightOnBl(r: BlRead | null | undefined, v: unknown): boolean {
  const x = numOf(v)
  if (x == null || x < 100) return false
  return numsOf(r).some((n) => weightClose(n, x))
}

/**
 * The weight both BLs carry, for the fill. When the two reads differ but one figure is printed on both BLs, that figure is the one
 * to keep (the other read took a neighbouring number); otherwise the HBL's, then the MBL's.
 */
export function agreedWeight(h: BlRead | null | undefined, hv: unknown, m: BlRead | null | undefined, mv: unknown): string | null {
  const s = (v: unknown) => (blank(v) ? null : String(v))
  if (s(hv) && s(mv) && !eqWeight(hv, mv)) {
    if (weightOnBl(h, mv)) return s(mv)
    if (weightOnBl(m, hv)) return s(hv)
  }
  return s(hv) ?? s(mv)
}

function row(key: string, label: string, bl: unknown, other: unknown, same: (a: unknown, b: unknown) => boolean): CompareRow {
  const b = blank(bl) ? null : String(bl)
  const o = blank(other) ? null : String(other)
  return { key, label, bl: b, other: o, status: !b ? 'could not read' : !o ? 'not on booking' : same(b, o) ? 'match' : 'differs' }
}
const eqTight = (a: unknown, b: unknown) => tight(a) === tight(b)
const eqNum = (a: unknown, b: unknown) => { const x = numOf(a); const y = numOf(b); return x != null && y != null && x === y }
const eqWeight = (a: unknown, b: unknown) => { const x = numOf(a); const y = numOf(b); return x != null && y != null && weightClose(x, y) }

const sumOf = (list: (number | string | null | undefined)[]) => { const ns = list.map(numOf).filter((n): n is number => n != null); return ns.length ? ns.reduce((s, n) => s + n, 0) : null }
const bookedNos = (b: BookingFacts) => b.containers.map((c) => tight(c.no)).filter(Boolean)

/** The BL against the booking: every field the BL carries, then the containers. */
export function compareWithBooking(slot: 'HBL' | 'MBL', read: BlRead, b: BookingFacts): CompareRow[] {
  const gross = sumOf(b.containers.map((c) => c.gross_kg)) ?? numOf(b.grossKg)
  const net = sumOf(b.containers.map((c) => c.net_kg)) ?? numOf(b.netKg)
  const rows: CompareRow[] = [
    row('bl_no', `${slot} number`, read.bl_no, slot === 'HBL' ? b.hblNo : b.mblNo, eqTight),
    // the MBL names the agents as shipper and consignee, so only the HBL's parties are held against the booking
    ...(slot === 'HBL' ? [
      row('shipper', 'Shipper', read.shipper, b.shipper, sameParty),
      row('consignee', 'Consignee', read.consignee, b.consignee, sameParty),
      // "SAME AS CONSIGNEE" on the BL against the consignee's name on the booking, and the other way round (same rule as the sync)
      row('notify_party', 'Notify party', read.notify_party, b.notifyParty, (x, y) => sameParty(x, y) || (/SAME AS CONSIGNEE/i.test(String(x)) && (/SAME AS CONSIGNEE/i.test(String(y)) || sameParty(y, b.consignee) || sameParty(read.consignee, y))) || (/SAME AS CONSIGNEE/i.test(String(y)) && sameParty(x, b.consignee))),
    ] : []),
    row('vessel', 'Vessel', read.vessel, b.vessel, (x, y) => near(x, y) || printedOn(read, y, 4)),
    row('voyage', 'Voyage', read.voyage, b.voyage, (x, y) => eqTight(x, y) || sameVoyage(x, y) || printedOn(read, y)),
    row('pol', 'POL', read.pol ?? portOnBl(read, b.pol), b.pol, samePort),
    row('pod', 'POD', read.pod ?? portOnBl(read, b.pod), b.pod, samePort),
    row('fpod', 'FPOD', read.fpod, b.fpod, samePort),
    row('packages', 'Packages', read.packages, sumOf(b.containers.map((c) => c.packages)) ?? b.packages, eqNum),
    row('gross_weight_kg', 'Gross kg', read.gross_weight_kg, gross, (x, y) => eqWeight(x, y) || weightOnBl(read, y)),
    row('net_weight_kg', 'Net kg', read.net_weight_kg, net, (x, y) => eqWeight(x, y) || weightOnBl(read, y)),
    row('freight_terms', 'Freight terms', read.freight_terms, b.freightTerms?.[slot], (x, y) => norm(x) === norm(y)),
  ]
  const have = bookedNos(b)
  const onBl = read.containers.map((c) => tight(c.no))
  if (onBl.length || have.length) {
    const missing = have.filter((n) => !onBl.includes(n))
    const extra = onBl.filter((n) => !have.includes(n))
    rows.push({ key: 'containers', label: 'Containers', bl: onBl.length ? onBl.join(', ') : null, other: have.length ? have.join(', ') : null,
      status: !onBl.length ? 'could not read' : !have.length ? 'not on booking' : !missing.length && !extra.length ? 'match' : 'differs' })
  }
  for (const c of read.containers) {
    const mine = b.containers.find((x) => tight(x.no) === tight(c.no))
    if (!mine) continue
    if (c.seal || mine.seal) rows.push(row(`seal:${c.no}`, `Seal of ${c.no}`, c.seal, mine.seal, eqTight))
  }
  return rows
}

/** The HBL against the MBL: what both must say the same. */
export function compareHblMbl(h: BlRead, m: BlRead): CompareRow[] {
  const rows: CompareRow[] = [
    row('vessel', 'Vessel', h.vessel, m.vessel, (x, y) => near(x, y) || printedOn(h, y, 4) || printedOn(m, x, 4)),
    row('voyage', 'Voyage', h.voyage, m.voyage, (x, y) => eqTight(x, y) || sameVoyage(x, y) || printedOn(h, y) || printedOn(m, x)),
    row('pol', 'POL', h.pol ?? portOnBl(h, m.pol), m.pol ?? portOnBl(m, h.pol), samePort),
    row('pod', 'POD', h.pod ?? portOnBl(h, m.pod), m.pod ?? portOnBl(m, h.pod), samePort),
    row('packages', 'Packages', h.packages, m.packages, eqNum),
    row('gross_weight_kg', 'Gross kg', h.gross_weight_kg, m.gross_weight_kg, (x, y) => eqWeight(x, y) || weightOnBl(h, y) || weightOnBl(m, x)),
  ]
  const hn = h.containers.map((c) => tight(c.no)); const mn = m.containers.map((c) => tight(c.no))
  if (hn.length || mn.length) rows.push({ key: 'containers', label: 'Containers', bl: hn.join(', ') || null, other: mn.join(', ') || null,
    status: !hn.length || !mn.length ? 'could not read' : hn.length === mn.length && hn.every((n) => mn.includes(n)) ? 'match' : 'differs' })
  for (const a of containerAgreement(h, m)) if (a.diffs.length) rows.push({ key: `c:${a.no}`, label: a.no, bl: a.diffs.map((d) => `${d.field} ${d.hbl ?? '-'}`).join(', '), other: a.diffs.map((d) => `${d.field} ${d.mbl ?? '-'}`).join(', '), status: 'differs' })
  return rows
}

/**
 * 19 Dec (Ameya: "when we have SI draft, thaat means only HBL will be uploaded, so check the HBL agaisnt the SI draft"): a booking with an SI
 * and no MBL has its HBL checked against the SI: shipper, consignee, notify party, containers (any valid number printed anywhere on either),
 * each container's seal, packages and weights where both print them, and the total packages and weights.
 */
export function compareHblSi(h: BlRead, si: BlRead): CompareRow[] {
  const party = (x: unknown, y: unknown) => sameParty(x, y) || (/SAME AS CONSIGNEE/i.test(String(x)) && /SAME AS CONSIGNEE/i.test(String(y)))
  const rows: CompareRow[] = [
    row('shipper', 'Shipper', h.shipper, si.shipper, party),
    row('consignee', 'Consignee', h.consignee, si.consignee, party),
    row('notify_party', 'Notify party', h.notify_party, si.notify_party, (x, y) => party(x, y)
      || (/SAME AS CONSIGNEE/i.test(String(x)) && sameParty(y, h.consignee ?? si.consignee)) || (/SAME AS CONSIGNEE/i.test(String(y)) && sameParty(x, si.consignee ?? h.consignee))),
    row('packages', 'Packages', h.packages, si.packages, eqNum),
    row('gross_weight_kg', 'Gross kg', h.gross_weight_kg, si.gross_weight_kg, (x, y) => eqWeight(x, y) || weightOnBl(h, y) || weightOnBl(si, x)),
    row('net_weight_kg', 'Net kg', h.net_weight_kg, si.net_weight_kg, (x, y) => eqWeight(x, y) || weightOnBl(h, y) || weightOnBl(si, x)),
  ]
  const hn = containersAnywhere(h); const sn = containersAnywhere(si)
  if (hn.length || sn.length) {
    const onlyH = hn.filter((n) => !sn.includes(n)); const onlyS = sn.filter((n) => !hn.includes(n))
    rows.push({ key: 'containers', label: 'Containers', bl: hn.join(', ') || null, other: sn.join(', ') || null,
      status: !hn.length || !sn.length ? 'could not read' : !onlyH.length && !onlyS.length ? 'match' : 'differs' })
  }
  for (const a of containerAgreement(h, si)) {
    const d = a.diffs.filter((x) => x.field !== 'on the BL' && x.field !== 'type')
    if (d.length) rows.push({ key: `c:${a.no}`, label: a.no, bl: d.map((x) => `${x.field} ${x.hbl ?? '-'}`).join(', '), other: d.map((x) => `${x.field} ${x.mbl ?? '-'}`).join(', '), status: 'differs' })
  }
  return rows
}

export interface Agreement { no: string; both: boolean; diffs: { field: string; hbl: string | null; mbl: string | null }[]; merged: BlContainer }
/** Per container: on both BLs, and whether seal, type, packages and weights agree where both print them. */
export function containerAgreement(h: BlRead, m: BlRead): Agreement[] {
  const out: Agreement[] = []
  const all = [...new Set([...h.containers.map((c) => tight(c.no)), ...m.containers.map((c) => tight(c.no))])]
  for (const no of all) {
    const a = h.containers.find((c) => tight(c.no) === no)
    const b = m.containers.find((c) => tight(c.no) === no)
    const diffs: Agreement['diffs'] = []
    if (a && b) {
      const check = (field: string, x: unknown, y: unknown, same: (p: unknown, q: unknown) => boolean) => { if (!blank(x) && !blank(y) && !same(x, y)) diffs.push({ field, hbl: String(x), mbl: String(y) }) }
      check('seal', a.seal, b.seal, eqTight)
      check('type', a.type, b.type, (x, y) => sameCType(x as string, y as string))
      check('packages', a.packages, b.packages, eqNum)
      // a container's weight on one BL that is printed anywhere on the other counts as the same (the reader may have taken the
      // neighbouring column's figure, or read 26.100 as 26.1)
      const w = (x: unknown, y: unknown) => eqWeight(x, y) || weightOnBl(h, y) || weightOnBl(m, x)
      check('gross kg', a.gross_kg, b.gross_kg, w)
      check('net kg', a.net_kg, b.net_kg, w)
    } else diffs.push({ field: 'on the BL', hbl: a ? 'yes' : 'no', mbl: b ? 'yes' : 'no' })
    out.push({ no, both: !!(a && b), diffs, merged: { no, seal: a?.seal ?? b?.seal ?? null, type: a?.type ?? b?.type ?? null, packages: a?.packages ?? b?.packages ?? null, gross_kg: agreedWeight(h, a?.gross_kg, m, b?.gross_kg), net_kg: agreedWeight(h, a?.net_kg, m, b?.net_kg), valid: a?.valid !== false && b?.valid !== false } })
  }
  return out
}

/** The Admin's rules against the last HBL and MBL reads. A rule whose BL is not in yet is left out. */
export function checkRules(rules: BlRule[], reads: { HBL?: BlRead | null; MBL?: BlRead | null }, b: BookingFacts): RuleResult[] {
  const out: RuleResult[] = []
  const have = bookedNos(b)
  for (const rule of rules.filter((r) => r.active)) {
    if (rule.booking_type !== 'any' && rule.booking_type !== b.bookingType) continue
    if (rule.kind === 'hbl_mbl_agree') {
      if (!reads.HBL || !reads.MBL) continue
      const diff = compareHblMbl(reads.HBL, reads.MBL).filter((r) => r.status === 'differs')
      out.push({ rule, slot: 'HBL and MBL', status: diff.length ? 'fails' : 'passes', detail: diff.length ? `Differs: ${diff.map((d) => d.label).join(', ')}` : 'They agree.' })
      continue
    }
    const slots = rule.applies_to === 'both' ? (['HBL', 'MBL'] as const) : [rule.applies_to]
    for (const slot of slots) {
      const read = reads[slot]
      if (!read) continue
      if (rule.kind === 'party_contains' && rule.field) {
        const v = read[rule.field] as string | null | undefined
        const want = norm(rule.value)
        out.push({ rule, slot, status: blank(v) ? 'could not read' : want && norm(v).includes(want) ? 'passes' : 'fails', detail: blank(v) ? `The ${slot} ${fieldWord(rule.field)} could not be read.` : `The ${slot} says "${v}".` })
      } else if (rule.kind === 'matches_booking' && rule.field) {
        const v = read[rule.field] as string | null | undefined
        const mine = rule.field === 'consignee' ? b.consignee : rule.field === 'shipper' ? b.shipper : rule.field === 'notify_party' ? b.notifyParty : null
        out.push({ rule, slot, status: blank(v) ? 'could not read' : blank(mine) ? 'could not read' : sameParty(v, mine) ? 'passes' : 'fails', detail: blank(mine) ? `The booking has no ${fieldWord(rule.field)}.` : `${slot}: "${v ?? '-'}". Booking: "${mine}".` })
      } else if (rule.kind === 'containers_match') {
        const onBl = read.containers.map((c) => tight(c.no))
        const missing = have.filter((n) => !onBl.includes(n)); const extra = onBl.filter((n) => !have.includes(n))
        out.push({ rule, slot, status: !onBl.length ? 'could not read' : !missing.length && !extra.length ? 'passes' : 'fails',
          detail: !onBl.length ? `No container number could be read on the ${slot}.` : [missing.length && `not on the ${slot}: ${missing.join(', ')}`, extra.length && `not in Container info: ${extra.join(', ')}`].filter(Boolean).join('; ') || 'Same containers.' })
      } else if (rule.kind === 'seals_match') {
        const bad = read.containers.flatMap((c) => { const mine = b.containers.find((x) => tight(x.no) === tight(c.no)); return mine && c.seal && mine.seal && !eqTight(c.seal, mine.seal) ? [`${c.no}: ${c.seal} against ${mine.seal}`] : [] })
        const any = read.containers.some((c) => c.seal)
        out.push({ rule, slot, status: !any ? 'could not read' : bad.length ? 'fails' : 'passes', detail: !any ? `No seal number could be read on the ${slot}.` : bad.length ? bad.join('; ') : 'Seals agree where Container info has them.' })
      }
    }
  }
  return out
}

const fieldWord = (f: BlField) => ({ delivery_agent: 'delivery agent', origin_agent: 'origin agent', notify_party: 'notify party' } as Record<string, string>)[f] ?? f.replace(/_/g, ' ')

/**
 * Same container type whatever way it is printed: 20DC = 20DRY = 20DV = 20GP = 22G1 = 20' STANDARD; 40HC = 40'HQ = 40 HIGH CUBE = 45G1.
 * 18 Dec (Siddharth): "HBL type 20DC / MBL type 20DRY" was shown as a discrepancy.
 */
export function ctypeKey(v: string | null | undefined): string {
  const t = String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/FT|FEET|FOOT/, '')
  const iso = ({ '22G1': '20GP', '22G0': '20GP', '42G1': '40GP', '42G0': '40GP', '45G1': '40HC', '45G0': '40HC', '22R1': '20RF', '45R1': '40RH', '42R1': '40RF', '22U1': '20OT', '42U1': '40OT', '22P1': '20FR', '42P1': '40FR', '22T1': '20TK' } as Record<string, string>)[t]
  if (iso) return iso
  const size = t.match(/^(20|40|45)/)?.[1]
  if (!size) return t
  const r = t.slice(2)
  const hc = /HC|HQ|HIGHCUBE|HICUBE/.test(r)
  const kind = /RF|RH|REEFER|^RE$/.test(r) ? (hc || r.includes('RH') ? 'RH' : 'RF') : hc ? 'HC' : /OT|OPENTOP/.test(r) ? 'OT' : /FR|FLATRACK/.test(r) ? 'FR' : /TK|TANK/.test(r) ? 'TK' : /HD/.test(r) ? 'HD' : 'GP'
  return size + kind
}
export function sameCType(a: string | null | undefined, b: string | null | undefined): boolean {
  return !!ctypeKey(a) && ctypeKey(a) === ctypeKey(b)
}
