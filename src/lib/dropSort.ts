/**
 * Doc Drop (kr/004): the plain rules of what a dropped file is and which numbers on it count. No database, no React; tests/documents/drop.test.mjs runs them.
 * Order of trust, as Siddharth set it: the file's name, then its text, then who issued it. A number counts only beside its own label ("B/L No.", "Booking No."),
 * as one of our own references, or in the file's name; any other number on the page is ignored.
 */
import { linesText, type Row, type Spot } from './dropText'
import type { Line } from './blParse'

export type DropType = 'HBL' | 'HBL_DRAFT' | 'MBL' | 'MBL_DRAFT' | 'SI' | 'VGM' | 'CLP' | 'SHIPPING_BILL' | 'CI_PL' | 'AWB' | 'MSDS' | 'BOOKING_COPY' | 'DO' | 'CAN' | 'LEO' | 'PRE_ALERT' | 'CRO_FILE' | 'COO' | 'PHYTO_CERT'
  | 'INSURANCE_CERT' | 'LC' | 'OFFLOADING_LETTER' | 'FREIGHT_CERT' | 'CUST_FREIGHT_INV' | 'CUST_LOCAL_INV' | 'PAYMENT_PROOF' | 'TDS_LETTER' | 'LINE_FREIGHT_INV' | 'LINE_LOCAL_INV' | 'PURCHASE'

interface Rule { type: DropType; label: string; /** the document's name on an NVOCC booking */ nv: string; name?: RegExp; /** its printed title, near the top */ title?: RegExp; /** words that only this paper carries */ body?: RegExp; only?: 'Import' | 'Export' }
/** File names are matched with every run of other characters as one space, with a space at both ends. */
export const RULES: Rule[] = [
  { type: 'HBL', label: 'HBL', nv: 'BL', name: / (HBL|H BL|HOUSE BL|HOUSE B L|HOUSE BILL) / },
  { type: 'HBL_DRAFT', label: 'HBL draft', nv: 'BL draft' },
  { type: 'MBL', label: 'MBL', nv: 'Master BL', name: / (MBL|M BL|OBL|MASTER BL|MASTER B L|MASTER BILL|LINE BL) / },
  { type: 'MBL_DRAFT', label: 'MBL draft', nv: 'Master BL draft' },
  { type: 'SI', label: 'SI', nv: 'SI', name: / (SI|SHIPPING INSTRUCTIONS?|SI DRAFT) /, title: /\bSHIPPING INSTRUCTIONS?\b/ },
  { type: 'VGM', label: 'VGM', nv: 'VGM', name: / VGM /, title: /\bVERIFIED GROSS (MASS|WEIGHT)\b|\bVGM\b/, body: /VERIFIED GROSS MASS|\bSOLAS\b/ },
  { type: 'CLP', label: 'CLP', nv: 'CLP', name: / (CLP|CONTAINER LOAD PLAN|LOAD PLAN) /, title: /CONTAINER LOAD(ING)? PLAN/, only: 'Import' },
  { type: 'LEO', label: 'LEO (let export order)', nv: 'LEO', name: / (LEO|LET EXPORT) /, title: /\bLET EXPORT( ORDER)?\b/, only: 'Export' },
  { type: 'SHIPPING_BILL', label: 'Shipping bill', nv: 'Shipping Bill', name: / (SB|SHIPPING BILL|SHIPPINGBILL|CHECKLIST) /, title: /\bSHIPPING BILL\b/, body: /INDIAN CUSTOMS EDI|SB NO|DRAWBACK/ },
  { type: 'AWB', label: 'Air waybill', nv: 'Air Waybill', name: / (AWB|HAWB|MAWB|AIR WAYBILL) /, title: /\bAIR WAYBILL\b/ },
  { type: 'MSDS', label: 'MSDS', nv: 'MSDS', name: / (MSDS|SDS|SAFETY DATA) /, title: /SAFETY DATA SHEET/ },
  { type: 'BOOKING_COPY', label: 'Booking confirmation', nv: 'Booking Confirmation', name: / (BOOKING (CONFIRMATION|COPY|CONF)|BKG (CONF|COPY)|BC) /, title: /BOOKING (CONFIRMATION|ACKNOWLEDGE?MENT)/ },
  { type: 'CRO_FILE', label: 'CRO', nv: 'Line CRO', name: / (CRO|CONTAINER RELEASE|EMPTY RELEASE) /, title: /(CONTAINER|EMPTY) RELEASE ORDER|EMPTY CONTAINER RELEASE/, only: 'Export' },
  { type: 'DO', label: 'DO (delivery order)', nv: 'DO', name: / (DO|DELIVERY ORDER|EDO|E DO) /, title: /\bDELIVERY ORDER\b/, only: 'Import' },
  { type: 'CAN', label: 'Cargo Arrival Notice', nv: 'CAN', name: / (CAN|ARRIVAL NOTICE|CARGO ARRIVAL) /, title: /\bARRIVAL NOTICE\b/, only: 'Import' },
  { type: 'PRE_ALERT', label: 'Pre-alert', nv: 'Pre-alert', name: / (PRE ALERT|PREALERT) /, title: /\bPRE[- ]?ALERT\b/, only: 'Export' },
  { type: 'COO', label: 'Certificate of origin', nv: 'Certificate of Origin', name: / (COO|CERTIFICATE OF ORIGIN|ORIGIN CERTIFICATE) /, title: /CERTIFICATE OF ORIGIN|PREFERENTIAL TARIFF/ },
  { type: 'PHYTO_CERT', label: 'Phytosanitary or fumigation certificate', nv: 'Phytosanitary Certificate', name: / (PHYTO|PHYTOSANITARY|FUMIGATION) /, title: /PHYTOSANITARY|FUMIGATION CERTIFICATE|CERTIFICATE OF FUMIGATION/ },
  { type: 'INSURANCE_CERT', label: 'Insurance certificate', nv: 'Insurance Certificate', name: / (INSURANCE|MARINE POLICY) /, title: /(MARINE|CARGO).{0,30}(INSURANCE|POLICY)|CERTIFICATE OF INSURANCE|INSURANCE CERTIFICATE/ },
  { type: 'LC', label: 'Letter of credit (LC)', nv: 'Letter of Credit', name: / (LC|LETTER OF CREDIT) /, title: /DOCUMENTARY CREDIT|LETTER OF CREDIT/, body: /\bMT ?700\b|APPLICABLE RULES: ?UCP/ },
  { type: 'OFFLOADING_LETTER', label: 'Offloading letter', nv: 'Offloading Letter', name: / (OFFLOADING|OFF LOADING) /, title: /OFF ?-?LOADING LETTER/, only: 'Import' },
  { type: 'FREIGHT_CERT', label: 'Freight certificate', nv: 'Freight Certificate', name: / FREIGHT CERT(IFICATE)? /, title: /FREIGHT CERTIFICATE/, only: 'Import' },
  { type: 'TDS_LETTER', label: 'TDS letter', nv: 'TDS_LETTER', name: / (TDS|FORM 16A|FORM16A|16A) /, title: /FORM NO\.? ?16A|TDS (CERTIFICATE|DECLARATION|LETTER)/ },
  { type: 'PAYMENT_PROOF', label: 'Payment proof', nv: 'Payment Proof', name: / (UTR|NEFT|RTGS|IMPS|REMITTANCE|PAYMENT (ADVICE|PROOF|RECEIPT|SLIP|CONFIRMATION|SUCCESS)|ADVICE PAYMENT) /, title: /(PAYMENT|REMITTANCE) ADVICE|TRANSACTION (RECEIPT|SUCCESSFUL)|PAYMENT (SUCCESSFUL|CONFIRMATION)/, body: /\bUTR\b|\b(NEFT|RTGS|IMPS)\b/ },
  { type: 'CI_PL', label: 'Invoice and packing list', nv: 'Commercial Invoice + Packing List', name: / (CI|PL|CIPL|CI PL|COMMERCIAL INVOICE|PACKING LIST|INVOICE PACKING LIST|INV PL) /, title: /COMMERCIAL INVOICE|PACKING LIST|EXPORT INVOICE|INVOICE (CUM|&|AND) PACKING/ },
  { type: 'CUST_FREIGHT_INV', label: 'Freight invoice to customer', nv: 'Customer Invoice' },
  { type: 'CUST_LOCAL_INV', label: 'Local invoice to customer', nv: 'Customer Invoice' },
  { type: 'LINE_FREIGHT_INV', label: 'Line freight invoice', nv: 'PURCHASE' },
  { type: 'LINE_LOCAL_INV', label: 'Line local invoice', nv: 'PURCHASE' },
  { type: 'PURCHASE', label: 'Purchase invoice', nv: 'PURCHASE', name: / (PURCHASE|VENDOR) (INVOICE|INV|BILL) / },
]
export const ruleOf = (t: DropType): Rule => RULES.find((r) => r.type === t)!
export const typeLabel = (t: DropType): string => ruleOf(t).label

export const nameWords = (name: string) => ` ${name.toUpperCase().replace(/\.[A-Z0-9]{1,5}$/, '').replace(/[^A-Z0-9]+/g, ' ').trim()} `
const DRAFT_TEXT = /\bDRAFT\b(?!\s+SURVEY)/, DRAFT_NAME = / (DRAFTS?|DFT) /
const US = /\b(RKS GLOBAL|KINETIC LINE)\b/
/** Shipping lines by name, for "who issued it". */
const LINES = /\b(MAERSK|MSC\b|MEDITERRANEAN SHIPPING|CMA ?CGM|HAPAG|OCEAN NETWORK EXPRESS|COSCO|OOCL|ORIENT OVERSEAS|EVERGREEN|YANG MING|ZIM\b|HMM\b|HYUNDAI MERCHANT|WAN HAI|PIL\b|PACIFIC INTERNATIONAL LINES|UNIFEEDER|TRANSWORLD|EMIRATES SHIPPING|ESL\b|RCL\b|REGIONAL CONTAINER|SAMUDERA|INTERASIA|KMTC|SINOKOR|HEUNG|TS LINES|SITC|GOLD STAR|ARKAS|TURKON|WEC LINES|SEALAND|ANL\b|APL\b|SAFMARINE|HAMBURG S[UÜ]D|X-?PRESS FEEDERS|BLPL|GLOBAL FEEDER|FEEDERTECH|MERATUS|CORDELIA|SIMATECH|GRIMALDI|MESSINA|SHIPPING CORPORATION OF INDIA)/
const LINE_PREFIX = /^(MAEU|MSCU|MEDU|HLCU|ONEY|CMDU|COSU|OOLU|EGLV|YMLU|YMJA|ZIMU|HDMU|WHLC|PABV|SEAU|SUDU|APLU|ANNU|KMTC|SNKO|SITG|EPIR|RCLB|ARKU|TRKU|ESLI|EMIV|GOSU|UFSI|MCPU)/

/** Our name in the letterhead: above the first line that says whom the paper is for or who ships. */
const headed = (rows: Row[]) => { const top = rows.slice(0, 7), to = top.findIndex((l) => /\b(TO|BUYER|CUSTOMER|CONSIGNEE|SHIPPER|EXPORTER|M\/S)\b/.test(l.text)); return (to < 0 ? top : top.slice(0, to)).some((l) => US.test(l.text)) }

export interface Guess { type: DropType; points: number; why: string; at?: Spot }
export interface Sorted { guesses: Guess[]; /** certain enough to file by itself */ sure: DropType | null; draft: boolean }

/** What the paper is. `known` are the BL numbers that already stand on the matched booking, which settle House against Master better than anything printed. */
export function sortType(name: string, lines: Line[], opts: { blNo?: string | null; mbl?: (string | null)[]; hbl?: (string | null)[] } = {}): Sorted {
  const w = nameWords(name), rows = linesText(lines), head = rows.slice(0, 14), all = rows.map((r) => r.text).join('\n')
  const pts = new Map<DropType, Guess>()
  const add = (type: DropType, points: number, why: string, at?: Spot) => { const g = pts.get(type); if (!g) pts.set(type, { type, points, why, at }); else { g.points += points; g.why += `, ${why}`; g.at ??= at } }
  for (const r of RULES) {
    if (r.name && r.name.test(w)) add(r.type, 3, `the file name says ${r.label}`)
    const t = r.title && head.find((l) => r.title!.test(l.text) && l.text.length < 90)
    if (t) add(r.type, 4, `its title says ${r.label}`, t.at)
    const b = r.body && rows.find((l) => r.body!.test(l.text))
    if (b) add(r.type, 1, 'its wording', b.at)
  }
  // an invoice: ours to a customer, the line's or another vendor's to us, or the exporter's own
  const inv = head.find((l) => /\bINVOICE\b/.test(l.text) && l.text.length < 90), ci = pts.get('CI_PL')
  if ((inv || / (INVOICE|INV|BILL) /.test(w)) && !(ci && ci.points >= 4)) {
    const ours = headed(rows), toUs = !ours && US.test(all)
    const freight = /\b(OCEAN|SEA|BASIC|BASE) ?FREIGHT\b|\bBUNKER\b/.test(all), local = /\bTHC\b|TERMINAL HANDLING|\bDOCUMENTATION\b|\bB\/?L (FEE|CHARGE)|\bDO (FEE|CHARGE)|SEAL (FEE|CHARGE)|\bMUC\b/.test(all)
    const gst = /\bGSTIN\b|\bSAC\b|\bHSN\/SAC\b/.test(all), line = LINES.test(rows.slice(0, 12).map((l) => l.text).join('\n'))
    if (ours && gst) { if (freight || !local) add('CUST_FREIGHT_INV', freight ? 5 : 2, 'our own invoice', inv?.at); if (local || !freight) add('CUST_LOCAL_INV', local && !freight ? 5 : 2, 'our own invoice', inv?.at) }
    else if (toUs && line) add(freight ? 'LINE_FREIGHT_INV' : 'LINE_LOCAL_INV', 5, "a shipping line's invoice to us", inv?.at)
    else if (toUs && gst) add('PURCHASE', 5, "a vendor's invoice to us", inv?.at)
    else if (/\b(FOB|CIF|CFR|EXW|INCOTERMS?|COUNTRY OF ORIGIN|MARKS (AND|&) N)/.test(all)) add('CI_PL', 4, "an exporter's invoice", inv?.at)
  }
  // a bill of lading: House or Master
  const bl = head.find((l) => /\bBILL OF LADING\b|\bSEA ?WAYBILL\b|\bWAYBILL\b/.test(l.text) && !/AIR WAYBILL/.test(l.text)), nameBl = / (BL|B L|BILL OF LADING|SWB|WAYBILL|TLX|TELEX) /.test(w)
  const draft = DRAFT_NAME.test(w) || rows.slice(0, 60).some((l) => DRAFT_TEXT.test(l.text) && !/MATE|TERMS/.test(l.text))
  if (bl || nameBl || pts.has('HBL') || pts.has('MBL')) {
    const tight = (v: string | null | undefined) => (v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, ''), no = tight(opts.blNo)
    if (bl || nameBl) { add('HBL', 2, 'it is a bill of lading', bl?.at); add('MBL', 2, 'it is a bill of lading', bl?.at) }
    if (no && (opts.mbl ?? []).some((x) => tight(x) === no)) add('MBL', 6, "its number is the booking's MBL")
    else if (no && (opts.hbl ?? []).some((x) => tight(x) === no)) add('HBL', 6, "its number is the booking's HBL")
    else {
      const top = rows.slice(0, 5).map((l) => l.text).join('\n')
      if (LINE_PREFIX.test(no)) add('MBL', 3, "a shipping line's BL number")
      if (LINES.test(top)) add('MBL', 3, 'issued by a shipping line')
      if ((headed(rows) && !LINES.test(top)) || /^(KL|RKS)/.test(no)) add('HBL', 4, 'issued by us')
    }
  }
  const out = [...pts.values()].sort((a, b) => b.points - a.points)
  // only the best of the House and Master pair carries "draft"
  for (const g of out) if (draft && (g.type === 'HBL' || g.type === 'MBL')) { g.type = g.type === 'HBL' ? 'HBL_DRAFT' : 'MBL_DRAFT'; g.why += ', it says draft' }
  const [a, b] = out
  return { guesses: out.filter((g) => g.points >= Math.max(2, (a?.points ?? 0) - 3)).slice(0, 4), sure: a && a.points >= 3 && a.points - (b?.points ?? 0) >= 2 ? a.type : null, draft }
}

export type NoKind = 'ref' | 'bl' | 'booking' | 'awb' | 'invoice' | 'container' | 'name'
export interface DropNo { no: string; kind: NoKind; at?: Spot }
const OURS = /\b(RKSF|KLNVO|KLFF?|KLSOH|KLJEA|KLNSA)[A-Z]{0,6}\d{6,14}\b/g
const VALUE = /^[A-Z0-9][A-Z0-9/-]{4,24}$/
const LABELS: { kind: NoKind; re: RegExp }[] = [
  { kind: 'awb', re: /\b(?:M|H)?AWB\s*(?:NO|NUMBER|#)?\b/ },
  { kind: 'bl', re: /(?:\b(?:M|H|O)\.?\s?B\.?\/?\s?L|\bB\s?\/\s?L|\bBL|BILL OF LADING|SEA ?WAYBILL|\bWAYBILL|\bSWB)\s*(?:NO|NUMBER|NUM|NBR|#|REF)\b/ },
  { kind: 'booking', re: /\b(?:BOOKING|BKG)\s*(?:NO|NUMBER|NUM|NBR|REF(?:ERENCE)?|#)\b/ },
  { kind: 'invoice', re: /\b(?:INVOICE|INV|BILL)\s*(?:NO|NUMBER|NUM|#)\b/ },
  { kind: 'ref', re: /\b(?:OUR|JOB|SHIPMENT|FILE)\s*(?:REF(?:ERENCE)?|NO|NUMBER)\b/ },
]
export function iso6346(no: string): boolean {
  if (!/^[A-Z]{4}\d{7}$/.test(no)) return false
  let sum = 0
  for (let i = 0; i < 10; i++) { const n = no.charCodeAt(i) - 55, v = i < 4 ? n + Math.floor((n - 1) / 10) : Number(no[i]); sum += v * 2 ** i }
  return (sum % 11) % 10 === Number(no[10])
}
const looksNo = (v: string) => VALUE.test(v) && (v.match(/\d/g)?.length ?? 0) >= 4 && !/^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(v) && !/^\d{4}-\d{2}-\d{2}$/.test(v)

/** The numbers that count, each with where it stands on the page. */
export function dropNumbers(name: string, lines: Line[]): DropNo[] {
  const out = new Map<string, DropNo>()
  const put = (no: string, kind: NoKind, at?: Spot) => { const k = no.replace(/[^A-Z0-9]/g, ''); const old = out.get(k); if (!old || (old.kind === 'name' && kind !== 'name') || (old.kind === 'container' && kind !== 'container' && !iso6346(k))) out.set(k, { no: k, kind, at }) }
  for (const m of name.toUpperCase().replace(/\.[A-Z0-9]{1,5}$/, '').matchAll(/[A-Z0-9]+(?:[/-][A-Z0-9]+)*/g)) {
    for (const v of new Set([m[0], ...m[0].split(/[-/]/)])) if (v.length >= 7 && looksNo(v) && !/^(19|20)\d{6}$/.test(v)) put(v, iso6346(v) ? 'container' : 'name')
  }
  const rows = linesText(lines)
  rows.forEach((l, i) => {
    for (const m of l.text.matchAll(OURS)) put(m[0], 'ref', l.spot(m.index, m[0].length))
    for (const m of l.text.matchAll(/\b([A-Z]{4})[ -]?(\d{6})[ -/]?(\d)\b/g)) if (iso6346(m[1] + m[2] + m[3])) put(m[1] + m[2] + m[3], 'container', l.spot(m.index, m[0].length))
    for (const { kind, re } of LABELS) {
      const m = re.exec(l.text)
      if (!m) continue
      const from = m.index + m[0].length, rest = l.text.slice(from), lead = /^[\s.:#)-]*/.exec(rest)![0].length, v = /^[A-Z0-9][A-Z0-9/-]*/.exec(rest.slice(lead))?.[0] ?? ''
      if (looksNo(v)) { put(v, kind, l.spot(from + lead, v.length)); continue }
      if (v && lead < 3 && !/^(NO|NUMBER|DATE)/.test(v)) continue // the label goes on in words: a sentence, not a box
      // the value under the label, in its own column
      const x = l.spot(m.index, 1).x
      for (const n of rows.slice(i + 1, i + 4)) {
        if (n.at.page !== l.at.page || l.at.y - n.at.y > 40) break
        const c = n.cells.find((q) => q.x >= x - 12 && q.x <= x + 90 && looksNo(q.text.split(/\s+/)[0] ?? ''))
        if (c) { const w = c.text.split(/\s+/)[0]!; put(w, kind, n.spot(n.text.indexOf(w), w.length)); break }
      }
    }
  })
  return [...out.values()].slice(0, 60)
}

export interface Hit { no: string; how: 'ref' | 'hbl' | 'mbl' | 'booking' | 'awb' | 'invoice' | 'container'; kind: 'ff' | 'nv'; id: string; ref: string; customer: string | null; route: string | null; direction: string | null; mbl_no: string | null; hbl_no: string | null; live: boolean }
export interface Place { kind: 'ff' | 'nv'; id: string; ref: string; customer: string; route: string; direction: string; mbl: string | null; hbl: string | null; live: boolean; nos: DropNo[]; hows: Set<Hit['how']> }
/** Which kind of printed number may point at which field of a booking. A container alone never files anything: containers come back on other bookings. */
const FITS: Record<NoKind, Hit['how'][]> = { ref: ['ref', 'hbl', 'mbl', 'booking'], bl: ['hbl', 'mbl'], booking: ['booking', 'ref', 'mbl'], awb: ['awb', 'mbl', 'hbl'], invoice: ['invoice'], container: ['container'], name: ['ref', 'hbl', 'mbl', 'booking', 'awb', 'invoice'] }
export interface Where { sure: Place[]; maybe: Place[]; /** why a person has to say */ ask: string | null; /** a BL number printed on it that stands on no booking */ strange: DropNo[] }

export function sortBooking(nos: DropNo[], hits: Hit[], type: DropType | null): Where {
  const at = (only: (n: DropNo, h: Hit) => boolean) => {
    const m = new Map<string, Place>()
    for (const h of hits) {
      const n = nos.find((x) => x.no === h.no)
      if (!n || !FITS[n.kind].includes(h.how) || !only(n, h)) continue
      const p = m.get(h.kind + h.id) ?? { kind: h.kind, id: h.id, ref: h.ref, customer: h.customer ?? '', route: h.route ?? '', direction: h.direction ?? '', mbl: h.mbl_no, hbl: h.hbl_no, live: h.live, nos: [], hows: new Set() }
      if (!p.nos.includes(n)) p.nos.push(n)
      p.hows.add(h.how); m.set(h.kind + h.id, p)
    }
    return [...m.values()]
  }
  const strong = at((n) => n.kind !== 'container'), boxes = at((n) => n.kind === 'container').sort((a, b) => Number(b.live) - Number(a.live) || b.nos.length - a.nos.length)
  const isBl = !!type && /BL/.test(type) && type !== 'SHIPPING_BILL', known = new Set(hits.filter((h) => h.how !== 'container').map((h) => h.no))
  const strange = nos.filter((n) => n.kind === 'bl' && !known.has(n.no))
  if (strong.length === 1) {
    const p = strong[0]!, has = type?.startsWith('MBL') ? p.mbl : type?.startsWith('HBL') ? p.hbl : null, tight = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '')
    if (isBl && strange.length && [...p.hows].some((h) => h === 'hbl' || h === 'mbl') ) return { sure: [], maybe: strong, ask: `Two BL numbers are printed on it. ${p.nos[0]!.no} is on ${p.ref}; ${strange[0]!.no} is on no booking.`, strange }
    if (isBl && has && strange.length && !p.nos.some((n) => n.no === tight(has))) return { sure: [], maybe: strong, ask: `It says ${strange[0]!.no}, but ${p.ref} has ${type!.startsWith('MBL') ? 'MBL' : 'HBL'} ${has}.`, strange }
    return { sure: strong, maybe: [], ask: null, strange }
  }
  if (strong.length > 1) return { sure: [], maybe: strong.slice(0, 6), ask: 'Numbers of more than one booking are printed on it. Which one is it for?', strange }
  const live = boxes.filter((b) => b.live)
  if (live.length || boxes.length) return { sure: [], maybe: (live.length ? live : boxes).slice(0, 4), ask: 'Only container numbers match, and a container comes back on other bookings. Is it this one?', strange }
  return { sure: [], maybe: [], ask: null, strange }
}

/** A paper that belongs to the other side of the trade is asked about, never filed by itself. */
export const wrongSide = (t: DropType, direction: string): boolean => { const o = ruleOf(t).only; return !!o && !!direction && direction !== o && !/cross/i.test(direction) }
