/**
 * 7 Dec (Phase 36): the pure part of the BL reader (no imports, so it can be tested on real PDFs outside the app).
 * Text items (from pdf.js, or from OCR words placed the same way) → lines → cells; then each field by its printed label, plus containers,
 * seals, types, packages and weights per container.
 * Final decisions (15 Dec, "improve it ten fold"): every field on the BL is read (BL number and date, shipper, consignee, notify party,
 * delivery agent, POL, POD, FPOD, vessel and voyage, containers with seals, packages, weights, freight terms, number of originals), and a
 * field that is not found is left null so the screen says "could not read" (nothing is skipped silently).
 */
export interface BlContainer {
  no: string; seal?: string | null; type?: string | null; packages?: string | null; gross_kg?: string | null; net_kg?: string | null
  /** false when the number fails the ISO 6346 check digit (kept so a person sees it) */
  valid?: boolean
}
export interface BlRead {
  bl_no?: string | null; bl_date?: string | null; shipper?: string | null; consignee?: string | null; notify_party?: string | null
  vessel?: string | null; voyage?: string | null; pol?: string | null; pod?: string | null; fpod?: string | null
  packages?: string | null; gross_weight_kg?: string | null; net_weight_kg?: string | null; delivery_agent?: string | null; origin_agent?: string | null
  freight_terms?: string | null; originals?: string | null
  /** 18 Dec: cargo details for the booking (HS code without dots, description of goods, kind of package) */
  hs_code?: string | null; commodity?: string | null; package_type?: string | null
  /** 18 Dec: the whole party box as printed (name, address, phone, mail, GST, PAN), one line per printed line */
  consignee_block?: string | null; delivery_agent_block?: string | null; shipper_block?: string | null; notify_block?: string | null
  containers: BlContainer[]
  _scanned?: boolean
  /** how the file was read: the PDF's own text, or OCR of a scan or photo */
  _method?: 'text' | 'ocr'
}
export type BlField = Exclude<keyof BlRead, 'containers' | '_scanned' | '_method' | 'consignee_block' | 'delivery_agent_block' | 'shipper_block' | 'notify_block'>
/** Every field the reader looks for, in the order the BL check card lists them. */
export const BL_FIELDS: { key: BlField; label: string }[] = [
  { key: 'bl_no', label: 'BL number' }, { key: 'bl_date', label: 'BL date' }, { key: 'shipper', label: 'Shipper' }, { key: 'consignee', label: 'Consignee' },
  { key: 'notify_party', label: 'Notify party' }, { key: 'delivery_agent', label: 'Delivery agent' }, { key: 'origin_agent', label: 'Origin agent' },
  { key: 'pol', label: 'POL' }, { key: 'pod', label: 'POD' }, { key: 'fpod', label: 'FPOD' }, { key: 'vessel', label: 'Vessel' }, { key: 'voyage', label: 'Voyage' },
  { key: 'packages', label: 'Packages' }, { key: 'gross_weight_kg', label: 'Gross kg' }, { key: 'net_weight_kg', label: 'Net kg' },
  { key: 'freight_terms', label: 'Freight terms' }, { key: 'originals', label: 'Originals' },
  { key: 'commodity', label: 'Description of goods' }, { key: 'hs_code', label: 'HS code' }, { key: 'package_type', label: 'Kind of packages' },
]
export interface TextItem { str?: string; transform?: number[]; width?: number }

const DEFAULT_LABELS: Record<Exclude<BlField, 'hs_code' | 'commodity' | 'package_type'>, string[]> = {
  bl_no: ['B/L NO', 'B/L NUMBER', 'BILL OF LADING NO', 'BILL OF LADING NUMBER', 'BL NO', 'HBL NO', 'MBL NO', 'B/L NO.', 'BL NUMBER', 'B/L #', 'WAYBILL NO', 'SEA WAYBILL NO', 'DOCUMENT NO'],
  bl_date: ['PLACE AND DATE OF ISSUE', 'DATE OF ISSUE', 'B/L DATE', 'BL DATE', 'ISSUE DATE', 'SHIPPED ON BOARD DATE', 'ON BOARD DATE', 'LADEN ON BOARD', 'DATED'],
  fpod: ['PLACE OF DELIVERY', 'FINAL PLACE OF DELIVERY', 'FINAL DESTINATION', 'PORT OF DELIVERY', 'FPOD', 'DESTINATION'],
  net_weight_kg: ['NET WEIGHT', 'NET WT', 'N.W.', 'NETT WEIGHT'],
  freight_terms: ['FREIGHT TERMS', 'FREIGHT PAYABLE AT', 'FREIGHT AND CHARGES', 'FREIGHT'],
  originals: ['NUMBER OF ORIGINAL B/LS', 'NUMBER OF ORIGINAL B/L', 'NO. OF ORIGINAL B/LS', 'NO. OF ORIGINAL B/L', 'NO OF ORIGINAL BS/L', 'NUMBER OF ORIGINALS', 'NO. OF ORIGINALS', 'ORIGINAL B/L', 'ORIGINALS'],
  shipper: ['SHIPPER', 'SHIPPER/EXPORTER', 'EXPORTER'],
  consignee: ['CONSIGNEE'],
  notify_party: ['NOTIFY PARTY', 'NOTIFY PARTIES', 'NOTIFY'],
  vessel: ['OCEAN VESSEL', 'VESSEL AND VOYAGE NO', 'VESSEL AND VOYAGE', 'VESSEL NAME', 'VESSEL'],
  voyage: ['VOYAGE NO', 'VOYAGE', 'VOY NO', 'VOY.'],
  pol: ['PORT OF LOADING', 'LOADING PORT', 'POL'],
  pod: ['PORT OF DISCHARGE', 'DISCHARGE PORT', 'POD'],
  packages: ['NO. OF PACKAGES', 'NUMBER OF PACKAGES', 'TOTAL PACKAGES', 'PACKAGES'],
  gross_weight_kg: ['GROSS WEIGHT', 'GROSS WT', 'G.W.'],
  delivery_agent: ['FOR DELIVERY OF GOODS PLEASE APPLY TO', 'FOR DELIVERY PLEASE APPLY TO', 'DELIVERY AGENT', 'AGENT AT DESTINATION', 'DESTINATION AGENT', 'AGENT AT PORT OF DISCHARGE'],
  origin_agent: ['ORIGIN AGENT', 'AGENT AT ORIGIN', 'AGENT AT PORT OF LOADING', 'FORWARDING AGENT', 'FORWARDER', 'FREIGHT FORWARDER'],
}

export interface Cell { x: number; text: string }
export interface Line { y: number; cells: Cell[]; text: string }

const up = (s: string) => s.toUpperCase()
const meaningful = (s: string) => (s.match(/[A-Za-z0-9]/g) ?? []).length >= 3
/**
 * 18 Dec: printed form text that is not a value (seen on real MSC MBLs): "AND VOYAGE NO(see Clause 8 & 9)", "AGENT:", "NEGOTIABLE",
 * "PARTIES : (No responsibility shall attach…", "NAME AND FULL ADDRESS)". Such a value is dropped (could not read), never compared.
 */
export function junk(v: string | null | undefined): boolean {
  const t = String(v ?? '').trim()
  if (!t) return true
  return /\bSEE CLAUSE|\bCLAUSE\s*\d|NO RESPONSIBILITY|NOT TO BE RESPONSIBLE|FAILURE TO NOTIFY|NAME AND (FULL )?ADDRESS|^\(?NON[- ]?NEGOTIABLE\)?$|^NEGOTIABLE$|COMBINED TRANSPORT|VESSEL\s*\/\s*VOYAGE|^AND VOYAGE|SANCTIONED|^PARTIES\b|^REFERENCES\b|^\(?\s*COMPLETE NAME|^[A-Z .\/]{2,30}:$/i.test(t)
    // 18 Dec: a column heading read as the value ("Voyage No", "Container No, Seal No", "Port of Discharge"), or a masked box (XXXXXXXX)
    || /^X{4,}$/i.test(t.replace(/\s/g, ''))
    || /^(VOYAGE|VESSEL|CONTAINER|SEAL|PORT|PLACE|MARKS|DESCRIPTION|NUMBER|KIND|GROSS|NET|MEASUREMENT)\b[A-Z ,.&\/()-]{0,40}$/i.test(t) && /\b(NO|NOS|NUMBERS?|OF [A-Z ]+|AND [A-Z ]+|WEIGHT|PACKAGES|GOODS)\.?\s*$/i.test(t)
}

interface LabelHit { i: number; cell: Cell; label: string; rest: string }
/** Every place a label is printed as a label (heads its cell, or is followed by a colon), in the order the labels are given. */
function labelHits(lines: Line[], labels: string[]): LabelHit[] {
  const out: LabelHit[] = []
  for (const label of labels) {
    const L = up(label)
    for (let i = 0; i < lines.length; i++) {
      for (const cell of lines[i].cells) {
        const pos = up(cell.text).indexOf(L)
        if (pos < 0) continue
        // A label heads its cell ("PORT OF LOADING"), or is followed by a colon ("… B/L NO: X"). Whole words only ("POL" is not
        // "POLICY"), and fine print such as "SHIPPER'S LOAD, STOW" or "OF VESSEL ARRIVAL" is not a label.
        const after = cell.text.slice(pos + L.length)
        if (/^[A-Z]/i.test(after) || /^\s*['`’]/.test(after) || /^\s+[a-z]/.test(after)) continue   // "Consignee in accordance with…" is terms text
        if (pos > 0 && !/^\s*(NO\.?\s*)?[:#]/i.test(after)) continue
        const rest = cell.text.slice(pos + L.length).replace(/^[\s:.#\-/)(]+/, '').replace(/^(NO\.?|NUMBER)\s*[:.]?\s*/i, '').trim()
        out.push({ i, cell, label, rest })
      }
    }
  }
  return out
}

/** The value printed after a label: the rest of the label's cell, else the nearest cell below it (same column). */
function byLabel(lines: Line[], labels: string[]): { value: string; label: string } | null {
  for (const { i, cell, label, rest } of labelHits(lines, labels)) {
    if (meaningful(rest) && !junk(rest)) return { value: rest, label }
    for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) {
      const below = lines[j].cells.filter((c) => Math.abs(c.x - cell.x) < 60 && meaningful(c.text) && !junk(c.text))
      if (below.length) return { value: below[0].text, label }
    }
  }
  return null
}

/** Any label the reader knows, so a party box stops where the next box starts ("NOTIFY PARTY" under the consignee). */
const ALL_LABELS = (): string[] => Object.values(DEFAULT_LABELS).flat().filter((l) => l.length >= 5)
/**
 * 18 Dec: the whole party box under a label, as printed: the name line and the address, phone, mail, GST and PAN lines under it in the
 * same column, up to the next label or a gap. Used to check that RKS's own details are on the MBL consignee and the HBL delivery agent.
 */
function blockByLabel(lines: Line[], labels: string[]): string | null {
  const stops = ALL_LABELS().map(up)
  for (const { i, cell, rest } of labelHits(lines, labels)) {
    const got: string[] = []
    if (meaningful(rest) && !junk(rest)) got.push(rest)
    let x: number | null = got.length ? cell.x : null
    let misses = 0
    for (let j = i + 1; j < lines.length && got.length < 10; j++) {
      // stop at a big vertical gap (the box ended)
      if (Math.abs(lines[j - 1].y - lines[j].y) > 60) break
      const c = lines[j].cells.find((c) => Math.abs(c.x - (x ?? cell.x)) < (x == null ? 60 : 30))
      if (!c || !meaningful(c.text)) { if (++misses >= 2) break; continue }
      misses = 0
      const U = up(c.text)
      if (stops.some((l) => U.startsWith(l))) break
      if (junk(c.text)) { if (!got.length) continue; break }
      if (x == null) x = c.x
      got.push(c.text)
    }
    if (got.length) return got.join('\n')
  }
  return null
}

const CONTAINER = /\b([A-Z]{3}[UJZ])\s?(\d{6})\s?-?\s?(\d)\b/g
/** OCR reads O for 0, I or L for 1, S for 5, B for 8 (and the other way round): a loose pattern, fixed and kept only when the check digit passes. */
const CONTAINER_LOOSE = /\b([A-Z0-9]{3}[UJZ])\s?([0-9OILSBZ]{6})\s?-?\s?([0-9OILSBZ])\b/g
const toDigit: Record<string, string> = { O: '0', I: '1', L: '1', S: '5', B: '8', Z: '2' }
const toLetter: Record<string, string> = { '0': 'O', '1': 'I', '5': 'S', '8': 'B', '2': 'Z' }
export function iso6346Ok(no: string): boolean {
  const s = no.toUpperCase()
  if (!/^[A-Z]{4}\d{7}$/.test(s)) return false
  const val = (c: string) => { const n = c.charCodeAt(0) - 55; return n + Math.floor((n - 1) / 10) }
  let sum = 0
  for (let i = 0; i < 10; i++) sum += (i < 4 ? val(s[i]) : Number(s[i])) * 2 ** i
  return (sum % 11) % 10 === Number(s[10])
}
/** Container size and type as printed: 20GP, 40HC, 40'HC, 20' DV, 45G1, 22G1, 40 HIGH CUBE. */
const CTYPE = /\b(20|40|45)\s?'?\s?(GP|DV|DC|HC|HQ|HCRF|RF|RH|OT|FR|TK|HD|ST|STD|DRY|HIGH CUBE|REEFER|G1|R1|U1|P1|T1)\b|\b(22|25|42|45|L5)(G1|R1|U1|P1|T1)\b/i
/**
 * 18 Dec (Siddharth: "it somehow cannot read the decimal in the weight"): a weight as printed, whatever the separators.
 * 26,100.000 and 26.100,000 and 26100,000 and 26100.000 are all 26100. The last of "." and "," is the decimal mark when both are printed;
 * a lone "," is a thousands mark only in groups of three (1,000 or 26,100), otherwise it is the decimal mark (Turkish and European BLs);
 * several "." are thousands marks (26.100.500).
 */
export function weightNum(v: string | number | null | undefined): number | null {
  if (v == null) return null
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  const m = String(v).match(/\d[\d.,]*\d|\d/)
  if (!m) return null
  let t = m[0]
  const dot = t.lastIndexOf('.'); const com = t.lastIndexOf(',')
  if (dot >= 0 && com >= 0) t = dot > com ? t.replace(/,/g, '') : t.replace(/\./g, '').replace(',', '.')
  else if (com >= 0) t = /^\d{1,3}(,\d{3})+$/.test(t) ? t.replace(/,/g, '') : (t.split(',').length === 2 ? t.replace(',', '.') : t.replace(/,/g, ''))
  else if ((t.match(/\./g) ?? []).length > 1) t = t.replace(/\./g, '')
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}
/** The weight as plain text for the read (26100, 26100.5), or null. */
export const weightText = (v: string | number | null | undefined): string | null => { const n = weightNum(v); return n != null && n > 0 ? String(Math.round(n * 1000) / 1000) : null }

const PKG_WORDS = 'PACKAGES|PACKAGE|PKGS|PKG|CARTONS|CARTON|CTNS|CTN|PALLETS|PALLET|PLTS|BAGS|BAG|DRUMS|DRUM|BUNDLES|BUNDLE|CASES|CASE|PCS|PIECES|BLOCKS|SLABS|ROLLS|BOXES|BALES|COILS|CRATES|SKIDS|JUMBO BAGS|IBC'
const MONTHS: Record<string, string> = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' }
/** A printed date as YYYY-MM-DD (day first, as on Indian and most BLs; "MAR 05, 2026" also reads). */
export function blDate(text: string | null | undefined): string | null {
  if (!text) return null
  const t = text.toUpperCase()
  const pad = (n: string | number) => String(n).padStart(2, '0')
  const yr = (y: string) => (y.length === 2 ? `20${y}` : y)
  let m = t.match(/\b(\d{1,2})[\s./-]*(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*[\s.,/-]*(\d{4}|\d{2})\b/)
  if (m) return `${yr(m[3])}-${MONTHS[m[2]]}-${pad(m[1])}`
  m = t.match(/\b(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*[\s.]*(\d{1,2})(?:ST|ND|RD|TH)?[\s,]+(\d{4})\b/)
  if (m) return `${m[3]}-${MONTHS[m[1]]}-${pad(m[2])}`
  m = t.match(/\b(\d{4})[./-](\d{1,2})[./-](\d{1,2})\b/)
  if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`
  m = t.match(/\b(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})\b/)
  if (m && Number(m[2]) <= 12 && Number(m[1]) <= 31) return `${yr(m[3])}-${pad(m[2])}-${pad(m[1])}`
  return null
}
const WORD_NO: Record<string, string> = { ONE: '1', TWO: '2', THREE: '3', FOUR: '4', FIVE: '5', SIX: '6', ZERO: '0', NIL: '0' }

/** hints.blNo: the booking's own HBL/MBL number; when no label is printed as text, the BL number is taken if it appears anywhere. */
export function parseBl(lines: Line[], extraLabels: Partial<Record<BlField, string[]>> = {}, hints: { blNo?: string | null } = {}): { read: BlRead; used: Partial<Record<BlField, string>> } {
  const read: BlRead = { containers: [] }
  const used: Partial<Record<BlField, string>> = {}
  const front = lines.filter((l) => l.y > -20000)   // labels: page 1 only (later pages are terms and container riders)
  for (const f of Object.keys(DEFAULT_LABELS) as (keyof typeof DEFAULT_LABELS)[]) {
    const hit = byLabel(front, [...(extraLabels[f] ?? []), ...DEFAULT_LABELS[f]])
    if (hit) { read[f] = hit.value; used[f] = hit.label }
  }
  // 18 Dec: the party boxes in full, for the check of RKS's own details
  const block = (f: 'consignee' | 'delivery_agent' | 'shipper' | 'notify_party') => blockByLabel(front, [...(extraLabels[f] ?? []), ...DEFAULT_LABELS[f]])
  read.consignee_block = block('consignee'); read.delivery_agent_block = block('delivery_agent'); read.shipper_block = block('shipper'); read.notify_block = block('notify_party')
  for (const [f, b] of [['consignee', read.consignee_block], ['delivery_agent', read.delivery_agent_block], ['shipper', read.shipper_block], ['notify_party', read.notify_block]] as const) {
    if ((!read[f] || junk(read[f])) && b) read[f] = b.split('\n')[0]
  }
  // the BL number is one token
  if (read.bl_no) read.bl_no = read.bl_no.match(/[A-Z0-9][A-Z0-9\-/]{4,}/i)?.[0] ?? read.bl_no
  // a word printed in the BL number box is not a number ("NEGOTIABLE", "ORIGINAL", "COPY")
  if (read.bl_no && (!/\d/.test(read.bl_no) || /^(NON-?)?NEGOTIABLE$|^ORIGINAL$|^COPY$|^DRAFT$/i.test(read.bl_no))) read.bl_no = null
  // "VESSEL / VOYAGE" printed together: "MSC ANNA / 412W"
  if (read.vessel && !read.voyage && read.vessel.includes('/')) { const [v, voy] = read.vessel.split('/'); read.vessel = v.trim(); read.voyage = voy.trim() }
  // "MED SAMSUN - AU647R" (vessel and voyage in one box, as on MSC HBLs)
  if (read.vessel && !read.voyage) { const m = read.vessel.match(/^(.*\S)\s+-\s+([A-Z0-9]{3,12})$/i); if (m && /\d/.test(m[2])) { read.vessel = m[1].trim(); read.voyage = m[2] } }
  for (const f of ['shipper', 'consignee', 'notify_party', 'delivery_agent', 'origin_agent', 'vessel', 'voyage', 'pol', 'pod', 'fpod'] as const) if (read[f] && junk(read[f])) read[f] = null
  // a company name in a port box is the agent's box next to it, not a port (HBL "Place of delivery: RKS GLOBAL LOGISTICS", MBL "POD: MSC AGENCY")
  for (const f of ['pol', 'pod', 'fpod'] as const) if (read[f] && /\b(PVT|PRIVATE|LTD|LIMITED|LLC|AGENCY|LOGISTICS|SHIPPING|FORWARDING|CARGO|LOJISTIK)\b/i.test(read[f]!)) read[f] = null
  const all = lines.map((l) => l.text).join('\n')
  const tight = (x: string) => x.toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (!read.bl_no && hints.blNo && tight(hints.blNo).length >= 5 && tight(all).includes(tight(hints.blNo))) read.bl_no = hints.blNo
  // packages and weight: from their label when it carries a number, else from the text ("120 PACKAGES", the largest "… KGS")
  const num = (s?: string | null) => s?.match(/\d[\d,]*(\.\d+)?/)?.[0] ?? null
  // a "TOTAL … 1000 PACKAGES" line wins over the first per-container count; the container sum is used further down
  // a package count is a whole number ("8.86" in a packages box is a volume or a rate, not a count)
  const whole = (v: string | null) => (v && /\.\d*[1-9]/.test(v) ? null : v?.replace(/\.0+$/, '') ?? null)
  read.packages = whole(num(read.packages)) ?? all.match(new RegExp(`TOTAL[^\\n]{0,40}?(\\d[\\d,]*)\\s*(?:${PKG_WORDS})\\b`, 'i'))?.[1] ?? null
  const firstPkgs = all.match(/(\d[\d,]*)\s*(PACKAGES|PKGS|CARTONS|CTNS|PALLETS|BAGS|DRUMS|BUNDLES|CASES|PCS|PIECES|BLOCKS|SLABS)\b/i)?.[1] ?? all.match(/\bPKGS?\.?\s*:?\s*(\d[\d,]*)/i)?.[1] ?? null
  if (!weightText(read.gross_weight_kg)) {
    const kgs = [...all.matchAll(/(\d[\d.,]*\d|\d)\s*(?:KGS|KG|KILOS)\b/gi)].map((m) => weightNum(m[1]) ?? 0).filter((n) => n > 0)
    read.gross_weight_kg = kgs.length ? weightText(Math.max(...kgs)) : null
  } else read.gross_weight_kg = weightText(read.gross_weight_kg)
  // net weight the same way as gross, only from its own label
  read.net_weight_kg = weightText(read.net_weight_kg)
  // BL date: the label's value, else the first date after "DATE OF ISSUE" or "ON BOARD" anywhere
  read.bl_date = blDate(read.bl_date) ?? blDate(all.match(/(?:DATE OF ISSUE|ON BOARD|ISSUED ON|DATED)[^\n]{0,40}/i)?.[0]) ?? null
  // freight terms: PREPAID or COLLECT, from the label or anywhere on the BL ("FREIGHT PREPAID")
  const ft = `${read.freight_terms ?? ''} ${all}`.toUpperCase().match(/\b(PREPAID|COLLECT)\b/)
  read.freight_terms = ft ? (ft[1] === 'PREPAID' ? 'Prepaid' : 'Collect') : null
  // number of originals: a digit or a word ("THREE (3)", "3/3")
  const og = (read.originals ?? '').toUpperCase().match(/\b(\d)\b|\b(ONE|TWO|THREE|FOUR|FIVE|SIX|ZERO|NIL)\b/) ?? all.toUpperCase().match(/(?:ORIGINAL[^\n]{0,30}?)\b(\d)\b|\b(ONE|TWO|THREE|FOUR|FIVE|ZERO|NIL)\s*\(?\d?\)?\s*ORIGINAL/)
  read.originals = og ? (og[1] ?? WORD_NO[og[2] ?? ''] ?? null) : null
  // the BL number of a seaway bill or an express release still reads; a date inside it is not a BL number
  if (read.bl_no && blDate(read.bl_no) && !/[A-Z]/i.test(read.bl_no)) read.bl_no = null

  // 18 Dec: cargo details. HS code without dots (as the booking keeps it), description of goods ("SAID TO CONTAIN …"), kind of packages.
  const hs = all.match(/\bH\.?\s?S\.?\s*(?:CODE|NO\.?|NUMBER)?\s*[:#.\-]?\s*(\d{4}[\s.]?\d{2}(?:[\s.]?\d{2})?(?:[\s.]?\d{2})?)\b/i) ?? all.match(/\bHTS?\s*(?:CODE)?\s*[:#.\-]?\s*(\d{4}[\s.]?\d{2}(?:[\s.]?\d{2})?)\b/i)
  read.hs_code = hs ? hs[1].replace(/\D/g, '') : null
  const stcLine = lines.findIndex((l) => /\b(SAID TO CONTAIN|S\.\s?T\.\s?C\.?|STC)\b/i.test(l.text))
  let goods: string | null = null
  if (stcLine >= 0) {
    const t = lines[stcLine].text
    goods = t.slice(t.search(/\b(SAID TO CONTAIN|S\.\s?T\.\s?C\.?|STC)\b/i)).replace(/^(SAID TO CONTAIN|S\.\s?T\.\s?C\.?|STC)\s*[:\-]?\s*/i, '').trim()
    if (!meaningful(goods) && lines[stcLine + 1]) goods = lines[stcLine + 1].text.trim()
  }
  if (!goods || junk(goods)) {
    const d = byLabel(front, ['DESCRIPTION OF GOODS', 'DESCRIPTION OF PACKAGES AND GOODS', 'KIND OF PACKAGES; DESCRIPTION OF GOODS', 'DESCRIPTION'])
    goods = d && !new RegExp(CONTAINER.source).test(d.value.toUpperCase()) ? d.value : null
  }
  // the goods only: no package count in front, no weights or marks after
  read.commodity = goods ? goods.replace(new RegExp(`^\\d[\\d,]*\\s*(?:X\\s*)?(?:${PKG_WORDS})\\s*(?:OF\\s+)?`, 'i'), '').replace(/\s{2,}.*$/, '').replace(/\d[\d,.]*\s*(KGS|KG|CBM|M3)\b.*$/i, '').trim().slice(0, 160) || null : null
  if (read.commodity && junk(read.commodity)) read.commodity = null
  // the shipper's or consignee's name read as the goods
  const key = (v?: string | null) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (read.commodity && [read.shipper, read.consignee, read.notify_party].some((p) => p && key(p).length > 5 && (key(read.commodity).startsWith(key(p)) || key(p).startsWith(key(read.commodity))))) read.commodity = null
  const pkWord = all.toUpperCase().match(new RegExp(`\\d[\\d,]*\\s*(${PKG_WORDS})\\b`))?.[1] ?? null
  const PKG_NAME: Record<string, string> = { PKGS: 'PACKAGES', PKG: 'PACKAGES', PACKAGE: 'PACKAGES', CTNS: 'CARTONS', CTN: 'CARTONS', CARTON: 'CARTONS', PLTS: 'PALLETS', PALLET: 'PALLETS', PCS: 'PIECES', BAG: 'BAGS', DRUM: 'DRUMS', BUNDLE: 'BUNDLES', CASE: 'CASES' }
  read.package_type = pkWord ? PKG_NAME[pkWord] ?? pkWord : null

  // containers and seals: each container number, and a seal, type, packages and weights written on its line or the line below
  const seen = new Set<string>()
  const SEAL = /SEAL(?:\s*(?:NO|NOS|NUMBER)\.?)?[\s:#.]*([A-Z0-9-]{4,})/
  const isContainer = (t: string) => new RegExp(CONTAINER.source).test(t) || new RegExp(CONTAINER_LOOSE.source).test(t)
  const found: { no: string; m: RegExpMatchArray; li: number; valid: boolean }[] = []
  for (const [i, l] of lines.entries()) {
    const u = l.text.toUpperCase()
    for (const m of u.matchAll(CONTAINER)) found.push({ no: m[1] + m[2] + m[3], m, li: i, valid: iso6346Ok(m[1] + m[2] + m[3]) })
    // the loose pattern only adds a number that the strict one missed and that passes the check digit once fixed
    for (const m of u.matchAll(CONTAINER_LOOSE)) {
      const head = m[1].split('').map((c) => toLetter[c] ?? c).join('')
      const digits = (m[2] + m[3]).split('').map((c) => toDigit[c] ?? c).join('')
      const no = head + digits
      if (iso6346Ok(no) && !found.some((f) => f.no === no)) found.push({ no, m, li: i, valid: true })
    }
  }
  for (const { no, m, li, valid } of found) {
    if (seen.has(no)) continue
    seen.add(no)
    const l = lines[li]
    const U = l.text.toUpperCase()
    const after = U.slice((m.index ?? 0) + m[0].length)
    const next = lines[li + 1] && !isContainer(lines[li + 1].text.toUpperCase()) ? lines[li + 1].text.toUpperCase() : ''
    // a seal on the same line, or on the next line in the same column ("TGHU3970206 20HD" / "SEAL PSA45538")
    const cellX = l.cells.find((c) => c.text.toUpperCase().includes(m[1]))?.x ?? 0
    const below = lines[li + 1]?.cells.find((c) => Math.abs(c.x - cellX) < 40)?.text.toUpperCase() ?? ''
    const seal = after.match(SEAL)?.[1] ?? after.match(/^\s*\/\s*([A-Z0-9-]{4,})/)?.[1] ?? (isContainer(below) ? null : below.match(SEAL)?.[1]) ?? null
    const near = `${after} ${next}`
    const type = near.match(CTYPE)?.[0]?.replace(/\s+/g, '').replace(/'/g, '') ?? U.slice(0, m.index ?? 0).match(CTYPE)?.[0]?.replace(/\s+/g, '').replace(/'/g, '') ?? null
    const pk = near.match(new RegExp(`(\\d[\\d,]*)\\s*(?:${PKG_WORDS})\\b`))?.[1] ?? null
    const kgs = [...near.matchAll(/(?:\b(NET|NETT|N\.W\.)[^0-9]{0,12})?(\d[\d.,]*\d|\d)\s*(?:KGS|KG|KILOS)\b/g)]
    let gross: string | null = null; let net: string | null = null
    for (const k of kgs) { const v = weightText(k[2]); if (!v) continue; if (k[1]) net = net ?? v; else gross = gross ?? v }
    if (gross && net && Number(net) > Number(gross)) [gross, net] = [net, gross]
    read.containers.push({ no, seal, type, packages: pk?.replace(/,/g, '') ?? null, gross_kg: gross, net_kg: net, valid })
  }
  // no printed total: the sum of the containers' packages when every container has one, else the first count on the BL
  if (!read.packages) {
    const pks = read.containers.map((c) => c.packages)
    read.packages = pks.length > 1 && pks.every(Boolean) ? String(pks.reduce((a, p) => a + Number(p), 0)) : firstPkgs
  }
  // several containers, each with its weight: a "gross weight" that is only one container's (the first row of the table) or smaller than
  // their sum is replaced by the sum (18 Dec, GNW HBL on RKSF2627000007 printed 26100,000 as the gross weight of a 17-box BL)
  if (read.containers.length > 1) {
    for (const [k, f] of [['gross_kg', 'gross_weight_kg'], ['net_kg', 'net_weight_kg']] as const) {
      const ws = read.containers.map((c) => weightNum(c[k]))
      if (!ws.every((w) => w != null && w > 0)) continue
      const sum = (ws as number[]).reduce((a, w) => a + w, 0)
      const cur = weightNum(read[f])
      if (cur == null || cur < sum * 0.98) read[f] = weightText(sum)
    }
  }
  // a BL with one container: the BL's own packages and weights are that container's
  if (read.containers.length === 1) {
    const c = read.containers[0]
    c.packages = c.packages ?? read.packages?.replace(/,/g, '') ?? null
    c.gross_kg = c.gross_kg ?? read.gross_weight_kg ?? null
    c.net_kg = c.net_kg ?? read.net_weight_kg ?? null
  }
  return { read, used }
}


/** One page's pdf.js text items → lines (same y, top first) → cells (split where the gap is wide, i.e. another column). */
export function linesFromItems(raw: TextItem[], page: number, tol = 2): Line[] {
  const items = raw.filter((i) => i.str && i.str.trim() && i.transform)
    .map((i) => ({ x: i.transform![4], y: Math.round(i.transform![5]) - page * 10000, w: i.width ?? 0, s: i.str! }))
  const rows = new Map<number, typeof items>()
  for (const it of items) {
    const key = [...rows.keys()].find((k) => Math.abs(k - it.y) <= tol) ?? it.y
    rows.set(key, [...(rows.get(key) ?? []), it])
  }
  const out: Line[] = []
  for (const [y, row] of [...rows.entries()].sort((a, b) => b[0] - a[0])) {
    row.sort((a, b) => a.x - b.x)
    const cells: Cell[] = []
    let end = -1e9
    for (const it of row) {
      if (cells.length && it.x - end < 12) cells[cells.length - 1].text += (it.x - end > 1.5 ? ' ' : '') + it.s
      else cells.push({ x: it.x, text: it.s })
      end = it.x + it.w
    }
    cells.forEach((c) => { c.text = c.text.replace(/\s+/g, ' ').trim() })
    out.push({ y, cells, text: cells.map((c) => c.text).join('  ') })
  }
  return out
}
