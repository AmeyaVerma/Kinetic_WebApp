// GENERATED from src/lib/blParse.ts by scripts/bl-shared.mjs. Do not edit here.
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
  /**
   * 18 Dec (Siddharth: "check the whole bl to make sure the weight isnt there"): the whole text of the BL as read (first pages), and every
   * number printed on it read every way its separators allow (26.100 as 26100 and as 26.1). A weight or an RKS detail that is printed
   * anywhere on the BL counts as there, wherever the box puts it.
   */
  _text?: string | null
  _nums?: number[]
  _scanned?: boolean
  /** how the file was read: the PDF's own text, or OCR of a scan or photo */
  _method?: 'text' | 'ocr'
  /** 18 Dec: each line's y and its cells' x, so a check can be read again exactly as the browser read it (support only) */
  _layout?: string
  /** 19 Dec: the reader's version (a read made by an older reader is read again by itself), and the BL layout (the issuer's heading) */
  _v?: number
  _layout_key?: string
  _layout_name?: string
  /** 19 Dec: values a person showed on the page, or read at a place a person showed on an earlier BL of the same layout */
  _taught?: { field: string; text: string; hint?: string }[]
  /** 19 Dec: places kept for this layout that were tried on this read (so a place with nothing printed in it is not read again and again) */
  _hints_seen?: string[]
}

/** 19 Dec: raise by one whenever the reading changes, so every booking's HBL and MBL are read again by the new reader on their own. */
export const READER_VERSION = 8 // 8 (22 Dec): headings run together, charge lines as ports, terms text as a party
export type BlField = Exclude<keyof BlRead, 'containers' | '_scanned' | '_method' | '_text' | '_layout' | '_nums' | '_v' | '_layout_key' | '_layout_name' | '_taught' | '_hints_seen' | 'consignee_block' | 'delivery_agent_block' | 'shipper_block' | 'notify_block'>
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
  bl_date: ['PLACE AND DATE OF ISSUE OF B/L', 'PLACE AND DATE OF ISSUE', 'DATE OF ISSUE', 'B/L DATE', 'BL DATE', 'ISSUE DATE', 'SHIPPED ON BOARD DATE', 'ON BOARD DATE', 'LADEN ON BOARD', 'DATED'],
  fpod: ['FINAL PLACE OF DELIVERY', 'PLACE OF DELIVERY', 'FINAL DESTINATION', 'PORT OF DELIVERY', 'FPOD', 'DESTINATION'],
  net_weight_kg: ['NET WEIGHT', 'NET WT', 'N.W.', 'NETT WEIGHT'],
  freight_terms: ['FREIGHT TERMS', 'FREIGHT PAYABLE AT', 'FREIGHT AND CHARGES', 'FREIGHT'],
  originals: ['NUMBER OF ORIGINAL B/LS', 'NUMBER OF ORIGINAL B/L', 'NO. OF ORIGINAL B/LS', 'NO. OF ORIGINAL B/L', 'NO OF ORIGINAL BS/L', 'NUMBER OF ORIGINALS', 'NUMBER OF ORGINALS', 'NUMBER OF ORIGINAL WAYBILLS', 'NO. OF ORIGINALS', 'ORIGINAL B/L', 'ORIGINALS'],
  shipper: ['SHIPPER/EXPORTER', 'SHIPPER / EXPORTER', 'SHIPPER', 'EXPORTER'],
  // 18 Dec: "(2) CONSIGNEE OR ORDER", "Consigned to order of" (VGL), "Notify address" (Gemline)
  consignee: ['CONSIGNEE OR ORDER', 'CONSIGNED TO ORDER OF', 'CONSIGNED TO', 'CONSIGNEE'],
  notify_party: ['NOTIFY PARTY', 'NOTIFY PARTIES', 'NOTIFY ADDRESS', 'NOTIFY'],
  vessel: ['OCEAN VESSEL', 'VESSEL AND VOYAGE NO', 'VESSEL AND VOYAGE', 'VESSEL NAME', 'VESSEL'],
  voyage: ['VOYAGE NO', 'VOYAGE', 'VOY NO', 'VOY.'],
  pol: ['PORT OF LOADING', 'LOADING PORT', 'POL'],
  pod: ['PORT OF DISCHARGE', 'DISCHARGE PORT', 'POD'],
  packages: ['NO. OF PACKAGES', 'NUMBER OF PACKAGES', 'NOS. OF PACKAGES', 'TOTAL PACKAGES', 'NO OF PKGS', 'NO. OF PKGS', 'PACKAGES'],
  gross_weight_kg: ['GROSS WEIGHT', 'GROSS WT', 'G.W.', 'CARGO WEIGHT'],
  delivery_agent: ['APPLICATION OF DELIVERY MUST BE MADE TO', 'APPLICATION OFDELIVERY MUST BE MADE TO', 'APPLICATION FOR DELIVERY MUST BE MADE TO', 'APPLICATION FOR DELIVERY', 'FOR DELIVERY OF GOODS PLEASE APPLY TO', 'FOR DELIVERY OF THE GOODS APPLY TO', 'FOR DELIVERY OF GOODS APPLY TO', 'FOR DELIVERY PLEASE APPLY TO', 'PLEASE DELIVERY APPLY TO', 'PLEASE APPLY FOR DELIVERY TO', 'APPLY FOR DELIVERY TO', 'DELIVERY APPLY TO', 'DELIVERY AGENT', 'AGENT AT DESTINATION', 'DESTINATION AGENT', 'AGENT AT PORT OF DISCHARGE', 'AGENT AT THE PORT OF DESTINATION', 'AGENT AT THE PORT OF DISCHARGE', 'AGENT AT PORT OF DESTINATION'],
  origin_agent: ['ORIGIN AGENT', 'AGENT AT ORIGIN', 'AGENT AT PORT OF LOADING', 'FORWARDING AGENT', 'FORWARDER', 'FREIGHT FORWARDER'],
}

/**
 * The BL's layout: the letters of its top printed lines on page 1 (the carrier's or forwarder's own heading), words with a digit left out
 * (BL numbers, dates). The same issuer prints the same heading on every BL.
 */
export function layoutKeyOf(lines: Line[]): { key: string; name: string } {
  const first = lines.filter((l) => l.y > -20000)
  const words: string[] = []
  const shown: string[] = []
  for (const l of first) {
    const w = l.text.split(/\s+/).filter((t) => t && !/\d/.test(t)).map((t) => t.toUpperCase().replace(/[^A-Z]/g, '')).filter((t) => t.length >= 2)
    if (!w.length) continue
    words.push(...w); shown.push(l.text.trim())
    if (words.join('').length >= 28) break
  }
  return { key: words.join('').slice(0, 40), name: shown.join(' / ').slice(0, 120) }
}

export interface Cell { x: number; text: string }
export interface Line { y: number; cells: Cell[]; text: string }

/**
 * 18 Dec: upper case for matching, one character for one character (so positions stay the same). Turkish BLs print labels with the
 * dotted capital I ("SHİPPER", "PORT OF LOADİNG", "NOTİFY") or the dotless i, and the reader never found those labels. Accents go too.
 */
export function plain(s: string): string {
  let out = ''
  for (const ch of s) {
    if (ch.length !== 1) { out += ch; continue }
    if (ch === 'İ') { out += 'I'; continue }
    if (ch === 'ı') { out += 'i'; continue }
    out += ch.normalize('NFD')[0] ?? ch
  }
  return out
}
export function fold(s: string): string {
  let out = ''
  for (const ch of plain(s)) { const U = ch.toUpperCase(); out += U.length === ch.length ? U : ch }
  return out
}
const up = fold
/** "Place ofDelivery", "PORT OFDISCHARGE", "Port ofLoading" (OCR and some PDFs drop the space): spaced again. */
export const spaceHeadings = (t: string): string => t.replace(/\b(of)(?=(delivery|discharge|loading|receipt|issue|lading|origin|destination)\b)/gi, '$1 ')
/** A port read as a port: never a charge line ("Destination Terminal Handling/LCL Service Charge" under "DESTINATION"). */
const notPort = (v: string) => /\b(CHARGES?|HANDLING|HAULAGE|SERVICE|FREIGHT|TARIFF|SURCHARGE|THC)\b/i.test(v)
/** Terms and conditions text read as a party ("DEFINITIONS" under an empty "For delivery of goods please apply to:" box). */
const termsWord = (v: string) => /^(DEFINITIONS?|TERMS( AND CONDITIONS)?|CONDITIONS( OF CARRIAGE)?|CLAUSES?|GENERAL( TERMS)?|INTERPRETATION)\b/i.test(fold(v.trim()))

/**
 * 22 Dec (Siddharth: "yes", apply the new rules to old reads): a read made by an older reader (a scan read by OCR in a browser before
 * reader 8) keeps its stored values until a browser reads it again. The checks clean such a read with the reader's current rules first,
 * so a heading or a charge line is never compared as a port and terms text never as a party. A value a person showed (_taught) is kept.
 */
export function cleanRead<T extends BlRead | null | undefined>(r: T): T {
  if (!r) return r
  const taught = new Set((r._taught ?? []).map((x) => x.field))
  const out: BlRead = { ...r }
  const keep = (f: string) => taught.has(f)
  for (const f of ['pol', 'pod', 'fpod'] as const) {
    const v = out[f]
    if (v && !keep(f) && (notPort(v) || junk(spaceHeadings(v)))) out[f] = null
  }
  for (const f of ['shipper', 'consignee', 'notify_party', 'delivery_agent', 'origin_agent'] as const) {
    const v = out[f]
    if (v && !keep(f) && (termsWord(v) || /\bINSERT NAME\b/i.test(v))) out[f] = null
  }
  if (out.vessel && !keep('vessel') && junk(out.vessel)) out.vessel = null
  const blockOf = { consignee_block: 'consignee', delivery_agent_block: 'delivery_agent', shipper_block: 'shipper', notify_block: 'notify_party' } as const
  for (const [f, owner] of Object.entries(blockOf) as [keyof typeof blockOf, string][]) {
    const v = out[f]
    if (v && !keep(owner) && !keep('own') && termsWord(v)) out[f] = null
  }
  return out as T
}
const meaningful = (s: string) => (s.match(/[A-Za-z0-9]/g) ?? []).length >= 3
/**
 * 18 Dec: printed form text that is not a value (seen on real MSC MBLs): "AND VOYAGE NO(see Clause 8 & 9)", "AGENT:", "NEGOTIABLE",
 * "PARTIES : (No responsibility shall attach…", "NAME AND FULL ADDRESS)". Such a value is dropped (could not read), never compared.
 */
export function junk(v: string | null | undefined): boolean {
  const t = fold(String(v ?? '').trim()).replace(/^\(\d{1,2}\)\s*/, '')
  if (!t) return true
  return /\bSEE CLAUSE|\bCLAUSE\s*\d|NO RESPONSIBILITY|NOT TO BE RESPONSIBLE|FAILURE TO NOTIFY|NAME AND (FULL )?ADDRESS|^\(?NON[- ]?NEGOTIABLE\)?$|^NEGOTIABLE$|COMBINED TRANSPORT|VESSEL\s*\/\s*VOYAGE|^AND VOYAGE|SANCTIONED|^PARTIES\b|^REFERENCES\b|^\(?\s*COMPLETE NAME|^[A-Z .\/]{2,30}:$/i.test(t)
    // 18 Dec: a column heading read as the value ("Voyage No", "Container No, Seal No", "Port of Discharge"), or a masked box (XXXXXXXX)
    || /^X{4,}$/i.test(t.replace(/\s/g, ''))
    // 18 Dec: a table heading read as the value ("TARE", "Measurement(CBM/M3)", "No. & Kind Pkgs Description of Goods", "KGS")
    || headingWords(t)
    || /^NO\.?\s*(&|AND)\s*KIND|KIND OF PACKAGES|DESCRIPTION OF (PACKAGES|GOODS)/i.test(t)
    // terms text run together without spaces (a Turkish heading read as one word), or "OR ORDER" left from "CONSIGNEE OR ORDER"
    // 24 Dec: the heading's own small print taken as the port (0033 MBL: "PLACE OF DELIVERY (if other than the Port of Discharge.)", 0057 HBL:
    // "PLACE OF FINAL DELIVERY BY ON CARRIERS (*)", "Combined Trans. only)"), and an unfilled form's prompt taken as a party (0018 MBL)
    || /\bOTHER THAN\b|\bPLACE OF (FINAL )?(DELIVERY|RECEIPT)\b|\bPORT OF (LOADING|DISCHARGE)\b|\bCOMBINED TRANS|\bON[- ]CARRIERS?\b|\bINSERT NAME\b|^&?\s*VOY(AGE)?\.?\s*NO\b/i.test(t)
    || /[A-Z]{32,}/i.test(t)
    || /^(OR )?(TO )?ORDER( OF)?:?$/i.test(t)
    // a heading or a clause, not a box's value ("(1) SHIPPER/EXPORTER" leaving "EXPORTER"; "SHIPPER'S LOAD STOW AND COUNT SAID TO CONTAIN")
    || /^(BILL OF LADING|SEA ?WAYBILL|WAYBILL|EXPORTER|SHIPPER|CONSIGNEE|NOTIFY( PARTY)?|PAGE \d+ OF \d+)$/i.test(t)
    || /SHIPPER\s*'?\s*S LOAD|SAID TO CONTAIN|\bAS (STATED|DECLARED|FURNISHED) BY (THE )?SHIPPER\b|\bCONTINUED ON ATTACHED\b|PARTICULARS FURNISHED|CARRIER NOT RESPONSIBLE/i.test(t)
    // the consignee box's own small print: "(This B/L is not negotiable unless marked \"to order\")" (GNW HBL on 0001, OCR)
    || /\bUNLESS\b.*\bORDER\b|^\(?\s*THIS B\s*\/?\s*L\b|NOT NEGOTIABLE UNLESS|\bRESPONSIBILITY SHALL ATTACH\b|"?MERCHANT"?\s*MEANS|\bCAR+[IT]ER SHALL BE\b|\bHOLDER OF THIS BILL\b/i.test(t)
    || /INRESPECTOFTHEGOODS|ONBEHALFOFTHEMERCHANT|MERCHANTMEANS|HOLDEROFTHISBILL|"?MEANS(THE|AND|ANY)|INHERENTVICE|CARRIAGEOFGOODSBYSEA|TOORDERSOINDICATE|SOINDICATE\)?:?$|CLAIMSHALLATTACH|FAILURETONOTI[FT]Y/i.test(t.replace(/[\s"]/g, ""))
    || /^(VOYAGE|VESSEL|CONTAINER|SEAL|PORT|PLACE|MARKS|DESCRIPTION|NUMBER|KIND|GROSS|NET|MEASUREMENT)\b[A-Z ,.&\/()-]{0,40}$/i.test(t) && /\b(NO|NOS|NUMBERS?|OF [A-Z ]+|AND [A-Z ]+|WEIGHT|PACKAGES|GOODS)\.?\s*$/i.test(t)
}

/** Only table-heading words: "TARE", "Measurement(CBM/M3)", "GROSS WT (KGS)", "KGS". */
const HEADING_WORDS = new Set(['TARE', 'CBM', 'KG', 'KGS', 'M3', 'MEASUREMENT', 'VOLUME', 'TYPE', 'MODE', 'SEAL', 'SEALS', 'WEIGHT', 'PACKAGES', 'PKGS', 'GROSS', 'NET', 'WT', 'CARGO', 'TOTAL', 'NO', 'OF', 'NOS'])
function headingWords(t: string): boolean {
  const w = t.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean)
  return w.length > 0 && w.length <= 5 && w.every((x) => HEADING_WORDS.has(x))
}

interface LabelHit { i: number; cell: Cell; label: string; rest: string }
/** Every place a label is printed as a label (heads its cell, or is followed by a colon), in the order the labels are given. */
function labelHits(lines: Line[], labels: string[]): LabelHit[] {
  const out: LabelHit[] = []
  for (const label of labels) {
    const L = up(label)
    for (let i = 0; i < lines.length; i++) {
      for (const cell of lines[i].cells) {
        const F = up(cell.text)
        const pos = F.indexOf(L)
        if (pos < 0) continue
        // A label heads its cell ("PORT OF LOADING"), or is followed by a colon ("… B/L NO: X"). Whole words only ("POL" is not
        // "POLICY"), and fine print such as "SHIPPER'S LOAD, STOW" or "OF VESSEL ARRIVAL" is not a label.
        const after = plain(cell.text).slice(pos + L.length)
        if (/^[A-Z]/i.test(after) || /^\s*['`’]/.test(after) || /^\s+[a-z]/.test(after)) continue   // "Consignee in accordance with…" is terms text
        // a label after another language's word and a slash ("GÖNDERİCİ / SHIPPER") is still a label
        // and a numbered box heading ("(2) CONSIGNEE OR ORDER", "9. VESSEL") is a label too
        if (pos > 0 && !/^\s*(NO\.?\s*)?[:#]/i.test(after) && !/[\/|(]\s*$/.test(F.slice(0, pos)) && !/^\s*\(?\d{1,2}[).]?\s*$/.test(F.slice(0, pos))) continue
        const rest = cell.text.slice(pos + L.length).replace(/^[\s:.#\-/)(]+/, '').replace(/^(NO\.?|NUMBER)\s*[:.]?\s*/i, '').trim()
        out.push({ i, cell, label, rest })
      }
    }
  }
  return out
}

/** The value printed after a label: the rest of the label's cell, else the nearest cell below it (same column). */
/** A label longer than the one looked for ("PORT OF DISCHARGE AGENT:" when looking for "PORT OF DISCHARGE"). */
const longerLabel = (rest: string) => /^[A-Z][A-Z\s.'&/-]{1,30}:\s*$/.test(fold(rest))
/** A printed heading, not a value: one the reader knows, or capital words ending in a colon ("CARRIER'S AGENTS ENDORSEMENTS:"). */
function labelLike(text: string): boolean {
  const F = fold(text).trim().replace(/^\(?\d{1,2}[).]\s*/, '')
  if (ALL_LABELS().some((l) => F.startsWith(fold(l)))) return true
  const m = F.match(/^([A-Z][A-Z\s'’.&()/-]+):/)
  return !!m && m[1].trim().length >= 10 && m[1].includes(' ')
}
export function byLabel(lines: Line[], labels: string[]): { value: string; label: string } | null {
  const hits = labelHits(lines, labels)
  const ordered = [...hits.filter((h) => !longerLabel(h.rest)), ...hits.filter((h) => longerLabel(h.rest))]
  for (const { i, cell, label, rest } of ordered) {
    if (meaningful(rest) && !junk(rest)) return { value: rest, label }
    // 18 Dec (GNW attach list "HBL No | GNW2601624EXY", MSC "SEA WAYBILL No. | MEDUAT456830"): the value printed just to the right
    if (!meaningful(rest)) {
      const end = cell.x + cell.text.length * 4.5
      const right = lines[i].cells.filter((c) => c.x > cell.x + 5 && c.x - end < 120).sort((a, b) => a.x - b.x)[0]
      if (right && meaningful(right.text) && !junk(right.text) && !labelLike(right.text)) return { value: right.text, label }
    }
    for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) {
      // the next row of headings under the column: the box ended empty (0017 MBL: "FINAL PLACE OF DELIVERY" over the cargo table's "TARE")
      if (lines[j].cells.some((c) => Math.abs(c.x - cell.x) < 60 && (labelLike(c.text) || headingWords(c.text)))) break
      const below = lines[j].cells.filter((c) => Math.abs(c.x - cell.x) < 60 && meaningful(c.text) && !junk(c.text))
      if (below.length) return { value: below[0].text, label }
    }
  }
  return null
}

/** Any label the reader knows, so a party box stops where the next box starts ("NOTIFY PARTY" under the consignee). */
const BOX_STOPS = ['ALSO NOTIFY', 'PRE-CARRIAGE', 'PRE CARRIAGE', 'PLACE OF RECEIPT', 'PLACE OF ISSUE', 'MARKS AND NUMBERS', 'MARKS & NOS', 'CONTAINER NO', 'BOOKING NO', 'EXPORT REFERENCES', 'PARTICULARS FURNISHED']
const ALL_LABELS = (): string[] => [...Object.values(DEFAULT_LABELS).flat().filter((l) => l.length >= 5), ...BOX_STOPS]
/** The right edge of the page the line is on (the widest text seen on that page), for a box with nothing printed to its right. */
function pageRight(lines: Line[], y: number): number {
  const page = Math.floor((y + 5000) / -10000) // linesFromItems puts page p at y - p*10000
  let max = 0
  for (const l of lines) if (Math.floor((l.y + 5000) / -10000) === page) for (const c of l.cells) if (c.text.length <= 80) max = Math.max(max, c.x + c.text.length * 4)
  return max || 595
}
/**
 * 18 Dec (Siddharth: "check clearly it may not be exactly below but it is in the same rectangle"): the whole party box under a label,
 * as printed. The box is a rectangle: from the label's left edge to the next thing printed to its right on the label's row (or the
 * middle of the page when nothing is), and from the label down to the next label inside that width or a wide gap. EVERY piece of text
 * inside that rectangle is taken, line by line, whether it sits under the name or further right (mobile and mail printed beside the
 * GST line, PAN at the far end of a line, a line indented under the address). Used to check that RKS's own details are on the MBL
 * consignee and the HBL delivery agent, and to hold the HBL parties against the booking.
 */
export function blockByLabel(lines: Line[], labels: string[]): string | null {
  const stops = ALL_LABELS().map(up)
  for (const { i, cell, rest } of labelHits(lines, labels)) {
    const left = cell.x - 8
    const others = lines[i].cells.filter((c) => c.x > cell.x + Math.max(140, cell.text.length * 5))
    // nothing on the label's own row: the next column's headings printed near it (MSC "CARRIER'S AGENTS ENDORSEMENTS:" beside the consignee box)
    const near = lines.filter((l) => l.y <= lines[i].y + 160 && l.y >= lines[i].y - 200).flatMap((l) => l.cells).filter((c) => c.x > cell.x + 240 && labelLike(c.text))
    const right = others.length ? Math.min(...others.map((c) => c.x)) - 2 : near.length ? Math.min(...near.map((c) => c.x)) - 2 : Math.max(cell.x + 230, pageRight(lines, lines[i].y) / 2 + 20)
    const inside = (c: Cell) => c.x >= left && c.x < right
    const got: string[] = []
    if (meaningful(rest) && !junk(rest)) got.push(rest)
    let lastY = lines[i].y
    for (let j = i + 1; j < lines.length && got.length < 16; j++) {
      const cells = lines[j].cells.filter(inside)
      if (!cells.length) { if (lastY - lines[j].y > 45) break; continue }
      // a wide empty band (the box ended), or the box has run far down the page
      if (lastY - lines[j].y > 45 || lines[i].y - lines[j].y > 220) break
      const first = up(cells[0].text)
      if (stops.some((l) => first.startsWith(l))) break
      const text = cells.map((c) => c.text).join('  ').trim()
      lastY = lines[j].y
      if (!meaningful(text)) continue
      if (junk(text)) { if (!got.length) continue; if (got.length >= 2) break; continue }
      got.push(text)
    }
    if (got.length) return got.join('\n')
  }
  return null
}

const CONTAINER = /\b([A-Z]{3}[UJZ])\s?(\d{6})\s?-?\s?(\d)\b/g
/** One container number, the owner code, the serial number and the check digit apart. */
export const CONTAINER_NO = /\b([A-Z]{3}[UJZ])\s?(\d{6})\s?-?\s?(\d)\b/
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
/**
 * 19 Dec (Ameya: "add containers found anywhere on both BLs"): every valid container number printed anywhere on the document, the
 * container table's rows and any other line the reader kept (a description, an attached list, a remark). Only numbers that pass the
 * ISO 6346 check digit count, so a reference that only looks like a container number is left out.
 */
export function containersAnywhere(read: Pick<BlRead, 'containers' | '_text'> | null | undefined): string[] {
  const out = new Set<string>()
  for (const c of read?.containers ?? []) { const n = String(c.no ?? '').toUpperCase().replace(/[^A-Z0-9]/g, ''); if (iso6346Ok(n)) out.add(n) }
  for (const m of String(read?._text ?? '').toUpperCase().matchAll(CONTAINER)) { const n = m[1] + m[2] + m[3]; if (iso6346Ok(n)) out.add(n) }
  return [...out]
}
/** Container size and type as printed: 20GP, 40HC, 40'HC, 20' DV, 45G1, 22G1, 40 HIGH CUBE. */
const CTYPE = /\b(20|40|45)\s?'?\s?(?:FT\.?\s?)?(GP|DV|DC|HC|HQ|HCRF|RF|RH|OT|FR|TK|HD|ST|STD|DRY|HIGH CUBE|REEFER|G1|R1|U1|P1|T1)\b|\b(22|25|42|45|L5)(G1|R1|U1|P1|T1)\b/i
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
/**
 * 18 Dec: every way a printed number can be read (26.100 is 26100 on a Turkish BL and 26.1 elsewhere; 26100,000 is 26100). Used to
 * look a weight up anywhere on the BL before calling it a discrepancy.
 */
export function numReadings(token: string): number[] {
  const t = token.trim()
  const out = new Set<number>()
  const add = (n: number) => { if (Number.isFinite(n) && n > 0) out.add(Math.round(n * 1000) / 1000) }
  const w = weightNum(t); if (w != null) add(w)
  add(Number(t.replace(/[.,]/g, '')))
  const dec = t.match(/^(.*?)[.,](\d{1,3})$/)
  if (dec) { add(Number(dec[1].replace(/[.,]/g, ''))); add(Number(`${dec[1].replace(/[.,]/g, '')}.${dec[2]}`)) }
  return [...out]
}
/** All numbers printed on a BL (each in every reading), for "is this weight anywhere on the BL". */
export function blNumbers(text: string): number[] {
  const out = new Set<number>()
  for (const m of text.matchAll(/\d[\d.,]*\d|\d/g)) for (const n of numReadings(m[0])) out.add(n)
  return [...out].slice(0, 1500)
}
/** The weight as plain text for the read (26100, 26100.5), or null. */
export const weightText = (v: string | number | null | undefined): string | null => { const n = weightNum(v); return n != null && n > 0 ? String(Math.round(n * 1000) / 1000) : null }

const PKG_WORDS = 'PACKAGES|PACKAGE|PKGS|PKG|CARTONS|CARTON|CTNS|CTN|PALLETS|PALLET|PLTS|BAGS|BAG|DRUMS|DRUM|BUNDLES|BUNDLE|CASES|CASE|PCS|PIECES|BLOCKS|BLOCK|SLABS|SLAB|ROLLS|BOXES|BALES|COILS|CRATES|SKIDS|JUMBO BAGS|IBC'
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

/** The text groups at the top of page 1's left half, top to bottom (up to three), for a form whose box headings are not text. */
function leftBoxes(lines: Line[]): string[][] {
  const page1 = lines.filter((l) => Math.floor((l.y + 5000) / -10000) === 0).sort((a, b) => b.y - a.y)
  const mid = pageRight(lines, page1[0]?.y ?? -9000) / 2
  const boxes: string[][] = []
  let lastY: number | null = null
  for (const l of page1) {
    const cells = l.cells.filter((c) => c.x < mid - 10)
    if (!cells.length) continue
    const text = cells.map((c) => c.text).join('  ').trim()
    if (!meaningful(text)) continue
    if (lastY != null && lastY - l.y > 45) break
    if (lastY == null || lastY - l.y > 18) { if (boxes.length === 3) break; boxes.push([]) }
    boxes[boxes.length - 1].push(text)
    lastY = l.y
  }
  return boxes
}

/** hints.blNo: the booking's own HBL/MBL number; when no label is printed as text, the BL number is taken if it appears anywhere. */
export function parseBl(lines: Line[], extraLabels: Partial<Record<BlField, string[]>> = {}, hints: { blNo?: string | null } = {}): { read: BlRead; used: Partial<Record<BlField, string>> } {
  // 22 Dec (Siddharth: "the BL checker ... runs itself without any manual adjustment"; scanned HBL on RKSF2627000010 printed
  // "Place ofDelivery"): a heading whose "of" is run into the next word is spaced again, so it is known as a heading, not read as a value
  lines = lines.map((l) => {
    const cells = l.cells.map((c) => ({ ...c, text: spaceHeadings(c.text) }))
    return { ...l, cells, text: cells.map((c) => c.text).join('  ') }
  })
  const read: BlRead = { containers: [] }
  const used: Partial<Record<BlField, string>> = {}
  const front = lines.filter((l) => l.y > -20000)   // labels: page 1 only (later pages are terms and container riders)
  // 18 Dec (GNW HBL on RKSF2627000016: "SEALED BY / SHIPPER  SHIPPED ON BOARD DATE" printed under the goods): the shipper, consignee
  // and notify boxes are above the goods, so their labels are looked for only above the first container or "SAID TO CONTAIN" line
  const goodsAt = front.find((l) => new RegExp(CONTAINER.source).test(l.text.toUpperCase()) || /\b(SAID TO CONTAIN|STC)\b/i.test(l.text))
  const top = goodsAt ? front.filter((l) => l.y > goodsAt.y) : front
  const PARTY = new Set(['shipper', 'consignee', 'notify_party'])
  for (const f of Object.keys(DEFAULT_LABELS) as (keyof typeof DEFAULT_LABELS)[]) {
    const hit = byLabel(PARTY.has(f) ? top : front, [...(extraLabels[f] ?? []), ...DEFAULT_LABELS[f]])
    if (hit) { read[f] = hit.value; used[f] = hit.label }
  }
  // 18 Dec: the party boxes in full, for the check of RKS's own details
  const block = (f: 'consignee' | 'delivery_agent' | 'shipper' | 'notify_party') => blockByLabel(PARTY.has(f) ? top : front, [...(extraLabels[f] ?? []), ...DEFAULT_LABELS[f]])
  read.consignee_block = block('consignee'); read.delivery_agent_block = block('delivery_agent'); read.shipper_block = block('shipper'); read.notify_block = block('notify_party')
  for (const [f, b] of [['consignee', read.consignee_block], ['delivery_agent', read.delivery_agent_block], ['shipper', read.shipper_block], ['notify_party', read.notify_block]] as const) {
    if ((!read[f] || junk(read[f])) && b) read[f] = b.split('\n')[0]
  }
  // 18 Dec (GNW HBL on RKSF2627000007): a BL whose box headings are part of the printed form, not text, has no SHIPPER / CONSIGNEE /
  // NOTIFY label to find. The top of page 1's left half is then read as the usual three boxes, top to bottom: shipper, consignee,
  // notify party, each a group of lines with a wider gap before the next.
  if (!read.shipper_block && !read.consignee_block && !read.notify_block) {
    const boxes = leftBoxes(top)
    const keys = [['shipper', 'shipper_block'], ['consignee', 'consignee_block'], ['notify_party', 'notify_block']] as const
    for (const [n, [f, bf]] of keys.entries()) {
      const box = boxes[n]
      if (!box) break
      read[bf] = box.join('\n')
      if (!read[f] || junk(read[f])) read[f] = box[0]
    }
  }
  // 18 Dec (MSC: "PLACE AND DATE OF ISSUE" over "MSC Antalya" and "12-Oct-2026" two rows down): a date printed a few rows under the
  // date label, the one nearest the label's column
  if (!blDate(read.bl_date)) {
    for (const { i, cell } of labelHits(front, [...(extraLabels.bl_date ?? []), ...DEFAULT_LABELS.bl_date])) {
      const c = front.slice(i + 1, i + 5).flatMap((l) => l.cells).filter((x) => x.x > cell.x - 30 && x.x < cell.x + 220 && blDate(x.text)).sort((a, b) => Math.abs(a.x - cell.x) - Math.abs(b.x - cell.x))[0]
      if (c) { read.bl_date = c.text; break }
    }
  }
  // the BL number is one token
  if (read.bl_no) read.bl_no = read.bl_no.match(/[A-Z0-9][A-Z0-9\-/]{4,}/i)?.[0] ?? read.bl_no
  // a word printed in the BL number box is not a number ("NEGOTIABLE", "ORIGINAL", "COPY")
  if (read.bl_no && (!/\d/.test(read.bl_no) || /^(NON-?)?NEGOTIABLE$|^ORIGINAL$|^COPY$|^DRAFT$/i.test(read.bl_no))) read.bl_no = null
  // "VESSEL / VOYAGE" printed together: "MSC ANNA / 412W"
  if (read.vessel && !read.voyage && read.vessel.includes('/')) { const [v, voy] = read.vessel.split('/'); read.vessel = v.trim(); read.voyage = voy.trim() }
  // "MED SAMSUN - AU647R" (vessel and voyage in one box, as on MSC HBLs)
  if (read.vessel && !read.voyage) { const m = read.vessel.match(/^(.*\S)\s+-\s+([A-Z0-9]{3,12})$/i); if (m && /\d/.test(m[2])) { read.vessel = m[1].trim(); read.voyage = m[2] } }
  // "MSC AURORA 1S645R" (vessel and voyage in one cell with no dash, Global Cargo System HBL on RKSF2627000010): the last word,
  // when it has letters and digits, is the voyage
  if (read.vessel && !read.voyage) { const m = read.vessel.match(/^([A-Z][A-Z .'-]*[A-Z])\s+([A-Z0-9]*\d[A-Z0-9]*)$/i); if (m && /[A-Z]/i.test(m[2]) && m[2].length >= 4 && m[2].length <= 10 && m[1].split(/\s+/).length >= 2) { read.vessel = m[1].trim(); read.voyage = m[2] } }
  // OCR reads the I of an MSC voyage as 1 ("1S645R" for IS645R)
  if (read.voyage && /^[1l][A-Z]\d{3}[A-Z]$/i.test(read.voyage)) read.voyage = `I${read.voyage.slice(1)}`.toUpperCase()
  for (const f of ['shipper', 'consignee', 'notify_party', 'delivery_agent', 'origin_agent', 'vessel', 'voyage', 'pol', 'pod', 'fpod'] as const) if (read[f] && junk(read[f])) read[f] = null
  for (const f of ['pol', 'pod', 'fpod'] as const) if (read[f] && notPort(read[f]!)) read[f] = null
  for (const f of ['shipper', 'consignee', 'notify_party', 'delivery_agent', 'origin_agent'] as const) if (read[f] && termsWord(read[f]!)) read[f] = null
  for (const f of ['consignee_block', 'delivery_agent_block', 'shipper_block', 'notify_block'] as const) if (read[f] && termsWord(read[f]!)) read[f] = null
  // 18 Dec (Gemline HBL on RKSF2627000009: "Vessel | Voyage No." over "AL SEEF  0004", the vessel printed under the voyage heading):
  // a port is not a vessel, and a voyage has a digit. A voyage with no digit is the vessel; the voyage is then the short token with a
  // digit printed beside the vessel on the row under the vessel heading.
  {
    const T = (x?: string | null) => String(x ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
    const portish = (v: string) => /\bPORT\b/i.test(v) || [read.pol, read.pod, read.fpod].some((p) => p && T(p).length >= 4 && T(p) === T(v))
    if (read.vessel && portish(read.vessel)) read.vessel = null
    if (read.voyage && !/\d/.test(read.voyage)) { if (!read.vessel && /[A-Z]{2}/i.test(read.voyage) && !portish(read.voyage)) read.vessel = read.voyage; read.voyage = null }
    if (!read.vessel || !read.voyage) {
      for (const { i, cell } of labelHits(front, [...(extraLabels.vessel ?? []), ...DEFAULT_LABELS.vessel])) {
        const row = front.slice(i + 1, i + 3).find((l) => l.cells.some((c) => c.x > cell.x - 20 && c.x < cell.x + 320 && meaningful(c.text) && !junk(c.text) && !labelLike(c.text)))
        if (!row) continue
        const cells = row.cells.filter((c) => c.x > cell.x - 20 && c.x < cell.x + 320 && meaningful(c.text) && !junk(c.text) && !labelLike(c.text))
        const name = cells.find((c) => /[A-Z]{2}/i.test(c.text) && (c.text.match(/\d/g) ?? []).length <= 3 && !portish(c.text))
        const voy = cells.find((c) => c !== name && /^[A-Z0-9][A-Z0-9\/.-]{1,11}$/i.test(c.text.trim()) && /\d/.test(c.text) && !blDate(c.text))
        if (!read.vessel && name) read.vessel = name.text.split('/')[0].trim()
        if (!read.voyage && voy) read.voyage = voy.text.trim()
        break
      }
    }
  }
  // a company name in a port box is the agent's box next to it, not a port (HBL "Place of delivery: RKS GLOBAL LOGISTICS", MBL "POD: MSC AGENCY")
  for (const f of ['pol', 'pod', 'fpod'] as const) if (read[f] && /\b(PVT|PRIVATE|LTD|LIMITED|LLC|AGENCY|LOGISTICS|SHIPPING|FORWARDING|CARGO|LOJISTIK)\b/i.test(read[f]!)) read[f] = null
  // 18 Dec: a party's tax number, phone or contact line in a port box is a neighbouring box, not a port
  for (const f of ['pol', 'pod', 'fpod'] as const) if (read[f] && (/\b(PAN|GST|IEC|TEL|PHONE|FAX|E-?MAIL|CONTACT|MOB)\b/i.test(read[f]!) || /\d{7,}/.test(read[f]!.replace(/[\s-]/g, '')))) read[f] = null
  const all = lines.map((l) => l.text).join('\n')
  const tight = (x: string) => x.toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (!read.bl_no && hints.blNo && tight(hints.blNo).length >= 5 && tight(all).includes(tight(hints.blNo))) read.bl_no = hints.blNo
  // packages and weight: from their label when it carries a number, else from the text ("120 PACKAGES", the largest "… KGS")
  const num = (s?: string | null) => s?.match(/\d[\d,]*(\.\d+)?/)?.[0] ?? null
  // a "TOTAL … 1000 PACKAGES" line wins over the first per-container count; the container sum is used further down
  // a package count is a whole number ("8.86" in a packages box is a volume or a rate, not a count)
  const whole = (v: string | null) => (v && /\.\d*[1-9]/.test(v) ? null : v?.replace(/\.0+$/, '') ?? null)
  // 18 Dec (0017 HBL: "TOTAL 10 BLOCKS" under the rows, the packages heading over the first row's "1 BLOCK"): a printed total wins
  const totalPk = all.match(new RegExp(`TOTAL[^\\n]{0,40}?(\\d[\\d,]*)\\s*(?:${PKG_WORDS})\\b`, 'i'))?.[1]?.replace(/,/g, '') ?? null
  // a count, not "20ft GP x 10" or "13X20GP" (the container count and size under a packages heading)
  const labelPk = read.packages && /^\D{0,3}\d[\d,]*\s*(FT\b|'|"|GP|DC|HC|HQ|DV|ST\b|X\b|X\d)/i.test(read.packages.trim()) ? null : whole(num(read.packages))?.replace(/,/g, '') ?? null
  read.packages = totalPk ?? labelPk
  const firstPkgs = all.match(/(\d[\d,]*)\s*(PACKAGES|PKGS|CARTONS|CTNS|PALLETS|BAGS|DRUMS|BUNDLES|CASES|PCS|PIECES|BLOCKS|BLOCK|SLABS|SLAB)\b/i)?.[1] ?? all.match(/\bPKGS?\.?\s*:?\s*(\d[\d,]*)/i)?.[1] ?? null
  // a "weight" under 100 kg on a container BL is a heading's digit ("M3") or a count, not the weight
  if ((weightNum(read.gross_weight_kg) ?? 0) < 100 && new RegExp(CONTAINER.source).test(all.toUpperCase())) read.gross_weight_kg = null
  if (!weightText(read.gross_weight_kg)) {
    const kgs = [...all.matchAll(/(\d[\d.,]*\d|\d)\s*(?:KGS|KG|KILOS)\b/gi)].map((m) => weightNum(m[1]) ?? 0).filter((n) => n > 0)
    read.gross_weight_kg = kgs.length ? weightText(Math.max(...kgs)) : null
  } else read.gross_weight_kg = weightText(read.gross_weight_kg)
  // net weight the same way as gross, only from its own label
  read.net_weight_kg = weightText(read.net_weight_kg)
  // BL date: the label's value, else the first date after "DATE OF ISSUE" or "ON BOARD" anywhere
  read.bl_date = blDate(read.bl_date) ?? blDate(all.match(/(?:DATE OF ISSUE|ON BOARD|ISSUED ON|DATED)[^\n]{0,40}/i)?.[0]) ?? null
  // freight terms: PREPAID or COLLECT, from the label or anywhere on the BL ("FREIGHT PREPAID")
  // "FREIGHT COLLECT" / "FREIGHT PREPAID" printed as a phrase wins; a heading that names both words
  // ("Freight and Charges (indicate whether prepaid or collect)", "PREPAID COLLECT" column titles) is never the answer
  const both = (t: string) => /PREPAID/.test(t) && /COLLECT/.test(t)
  const allUp = all.toUpperCase()
  const phrase = allUp.match(/\bFREIGHT\s*(?:IS\s*)?(PREPAID|COLLECT)\b|\b(PREPAID|COLLECT)\s*FREIGHT\b/)
  const labelUp = (read.freight_terms ?? '').toUpperCase()
  const lineFt = allUp.split('\n').filter((l) => !both(l)).join('\n').match(/\b(PREPAID|COLLECT)\b/)
  // a phrase on a line of its own ("FREIGHT COLLECT") beats one inside a sentence ("Freight prepaid shipments will be released...")
  const own = allUp.match(/(?:^|\n)\s*(?:FREIGHT\s*(?:IS\s*)?(PREPAID|COLLECT)|(PREPAID|COLLECT)\s*FREIGHT)\s*(?:[.,;]|\s{2}|\n|$)/)
  const labelWord = !both(labelUp) ? labelUp.match(/\b(PREPAID|COLLECT)\b/)?.[1] : undefined
  const bare = allUp.match(/(?:^|\n)\s*(PREPAID|COLLECT)\s*(?:\n|$)/)?.[1]
  const ftWord = labelWord ?? (own ? (own[1] ?? own[2]) : undefined) ?? bare ?? (/PAYABLE AT DESTINATION/.test(allUp) ? 'COLLECT' : undefined) ?? (phrase ? (phrase[1] ?? phrase[2]) : undefined) ?? lineFt?.[1]
  read.freight_terms = ftWord ? (ftWord === 'PREPAID' ? 'Prepaid' : 'Collect') : null
  // number of originals: a digit or a word ("THREE (3)", "3/3")
  const og = (read.originals ?? '').toUpperCase().match(/\b(\d)\b|\b(ONE|TWO|THREE|FOUR|FIVE|SIX|ZERO|NIL)\b/) ?? all.toUpperCase().match(/(?:ORIGINAL[^\n]{0,30}?)\b(\d)\b|\b(ONE|TWO|THREE|FOUR|FIVE|ZERO|NIL)\s*\(?\d?\)?\s*ORIGINAL/)
  read.originals = og ? (og[1] ?? WORD_NO[og[2] ?? ''] ?? null) : null
  // the BL number of a seaway bill or an express release still reads; a date inside it is not a BL number
  if (read.bl_no && blDate(read.bl_no) && !/[A-Z]/i.test(read.bl_no)) read.bl_no = null

  // 18 Dec: cargo details. HS code without dots (as the booking keeps it), description of goods ("SAID TO CONTAIN …"), kind of packages.
  // 30 Dec: the code ends with its line ("HS CODE: 251512" over "14 DAYS FREE TIME" was read as 25151214)
  const hs = all.match(/\bH\.?\s?S\.?\s*(?:CODE|NO\.?|NUMBER)?\s*[:#.\-]?\s*(\d{4}[ .]?\d{2}(?:[ .]?\d{2})?(?:[ .]?\d{2})?)\b/i) ?? all.match(/\bHTS?\s*(?:CODE)?\s*[:#.\-]?\s*(\d{4}[ .]?\d{2}(?:[ .]?\d{2})?)\b/i)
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
  const PKG_NAME: Record<string, string> = { BLOCK: 'BLOCKS', SLAB: 'SLABS', PKGS: 'PACKAGES', PKG: 'PACKAGES', PACKAGE: 'PACKAGES', CTNS: 'CARTONS', CTN: 'CARTONS', CARTON: 'CARTONS', PLTS: 'PALLETS', PALLET: 'PALLETS', PCS: 'PIECES', BAG: 'BAGS', DRUM: 'DRUMS', BUNDLE: 'BUNDLES', CASE: 'CASES' }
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
  // 18 Dec: the container table's heading (the nearest heading line above the row) says what its bare numbers are: a seal column
  // ("CTR & SEAL NO.", "Container  Seals  Type"), a weight column ("GROSS WEIGHT KG", "Cargo Weight (kg)", "GR WT(KGS)")
  const SEAL_SHAPE = /^[A-Z]{1,4}-?\d{5,12}$/
  const headingAbove = (li: number): string => {
    for (let h = li - 1; h >= Math.max(0, li - 80); h--) {
      const u = lines[h].text.toUpperCase()
      // a heading has no 5-digit number: "SEAL M2787878" under the row above, or a totals line, is not the table's heading (18 Dec, CMA CGM waybill on 0001)
      if (/\b(CONTAINER|CTR|CNTR)\b|\bSEAL|\bWEIGHT\b|\bWT\b|\bTARE\b/.test(u) && !isContainer(u) && !/\d{5,}/.test(u)) return lines.slice(Math.max(0, h - 2), h + 1).map((x) => x.text.toUpperCase()).join(' ')
    }
    return ''
  }
  for (const { no, m, li, valid } of found) {
    if (seen.has(no)) continue
    seen.add(no)
    const l = lines[li]
    const head = headingAbove(li)
    const sealCol = /\bSEAL/.test(head)
    const wtCol = /\bWEIGHT\b|\bWT\b|\bKGS?\b|\(KG\)/.test(head)
    const U = l.text.toUpperCase()
    const after = U.slice((m.index ?? 0) + m[0].length)
    const next = lines[li + 1] && !isContainer(lines[li + 1].text.toUpperCase()) ? lines[li + 1].text.toUpperCase() : ''
    // a seal on the same line, or on the next line in the same column ("TGHU3970206 20HD" / "SEAL PSA45538")
    const cellX = l.cells.find((c) => c.text.toUpperCase().includes(m[1]))?.x ?? 0
    const below = lines[li + 1]?.cells.find((c) => Math.abs(c.x - cellX) < 40)?.text.toUpperCase() ?? ''
    let seal = after.match(SEAL)?.[1] ?? after.match(/^\s*\/\s*([A-Z0-9-]{4,})/)?.[1] ?? (isContainer(below) ? null : below.match(SEAL)?.[1]) ?? null
    // 18 Dec (MSC rider: "Seal Number:" two lines under the container, the number on the line after): the container's own rows, up to the next container
    if (!seal) {
      for (let j = li + 1; j < Math.min(lines.length, li + 8) && !isContainer(lines[j].text.toUpperCase()); j++) {
        const u = lines[j].text.toUpperCase()
        if (!/\bSEAL/.test(u)) continue
        const v = u.match(/SEAL(?:\s*(?:NO|NOS|NUMBER)\.?)?\s*[:#.]\s*([A-Z0-9-]{4,})/)?.[1]
        // the number on the next line with text ("SealNumber:", blank lines, "EU31834174": MSC rider on RKSF2627000006)
        let nj = j + 1
        while (nj < Math.min(lines.length, j + 5) && !lines[nj].text.trim()) nj++
        const nx = lines[nj] && !isContainer(lines[nj].text.toUpperCase()) ? lines[nj].text.trim().toUpperCase() : ''
        seal = v ?? (/^[A-Z0-9-]{4,20}$/.test(nx) && /\d/.test(nx) ? nx : null)
        break
      }
    }
    // a row at the foot of a sheet: its "SEAL K0262111" line is at the top of the next sheet, before the next container (CMA CGM
    // waybill on RKSF2627000017)
    for (let j = li + 1; !seal && j < Math.min(lines.length, li + 80) && !isContainer(lines[j].text.toUpperCase()); j++) {
      seal = lines[j].text.trim().toUpperCase().match(/^SEAL(?:\s*(?:NO|NOS|NUMBER)\.?)?\s*[:#.]?\s+([A-Z]{0,4}-?\d[A-Z0-9-]{3,})$/)?.[1] ?? null
    }
    // a seal printed bare right under the container number, in its column (Gemline HBL on RKSF2627000009: "HJCU8366827" / "T012930")
    if (!seal && SEAL_SHAPE.test(below.trim()) && !CTYPE.test(below.trim()) && (lines[li + 1]?.cells.length ?? 0) === 1) seal = below.trim()
    // a seal printed bare in a seal column: right after the container ("EU31393777", "T012963"), or alone on a line of the container's rows ("K0262130")
    if (!seal && sealCol) {
      seal = after.trim().split(/\s+/).slice(0, 3).find((t) => SEAL_SHAPE.test(t) && !CTYPE.test(t)) ?? null
      for (let j = li + 1; !seal && j < Math.min(lines.length, li + 6) && !isContainer(lines[j].text.toUpperCase()); j++) {
        const t = lines[j].text.trim().toUpperCase()
        if (SEAL_SHAPE.test(t)) seal = t
      }
    }
    const near = `${after} ${next}`
    const ct = (x?: string) => x?.replace(/\s+/g, '').replace(/'/g, '').replace(/FT\.?/i, '').toUpperCase() ?? null
    const type = ct(near.match(CTYPE)?.[0]) ?? ct(U.slice(0, m.index ?? 0).match(CTYPE)?.[0]) ?? null
    const pk = near.match(new RegExp(`(\\d[\\d,]*)\\s*(?:${PKG_WORDS})\\b`))?.[1] ?? null
    const kgs = [...near.matchAll(/(?:\b(NET|NETT|N\.W\.)[^0-9]{0,12})?(\d[\d.,]*\d|\d)\s*(?:KGS|KG|KILOS)[A-Z]?\b/g)]   // OCR adds a letter: "27,900.000 KGY"
    let gross: string | null = null; let net: string | null = null
    for (const k of kgs) { const v = weightText(k[2]); if (!v) continue; if (k[1]) net = net ?? v; else gross = gross ?? v }
    // weights printed bare in a weight column ("27500", "25.320,00", "27180.000  2160"): the largest is the gross weight
    if (!gross && wtCol) {
      const ws = after.replace(/\d[\d.,]*\s*(CBM|M3)\b/g, ' ').trim().split(/\s+/).filter((t) => /^\d[\d.,]*$/.test(t)).map((t) => weightNum(t) ?? 0).filter((n) => n >= 500 && n <= 60000)
      if (ws.length) gross = weightText(Math.max(...ws))
    }
    // a weight printed with thousands and three decimals and no unit on the container's own line (Global Cargo System HBL on
    // RKSF2627000010: "HPCU2360146  1x 20 Ft.Dry Van STC  27,800.000")
    if (!gross) {
      const bare = after.match(/(?:^|\s)(\d{1,2}[,.]\d{3}[.,]\d{2,3})(?!\s*(?:CBM|M3|\d))(?:\s|$)/)?.[1]
      const n = bare ? weightNum(bare) : null
      if (n && n >= 500 && n <= 60000) gross = weightText(n)
    }
    if (gross && net && Number(net) > Number(gross)) [gross, net] = [net, gross]
    read.containers.push({ no, seal, type, packages: pk?.replace(/,/g, '') ?? null, gross_kg: gross, net_kg: net, valid })
  }
  // no printed total: the sum of the containers' packages when every container has one, else the first count on the BL.
  // 18 Dec: a count under the packages heading that is smaller than the number of containers, or is the first row's own count, is one
  // container's packages, not the BL's (MBL on RKSF2627000009: "PACKAGES" over "3 BLOCKS" of 13 containers, 27 in all)
  {
    const pks = read.containers.map((c) => c.packages)
    const sum = pks.length > 1 && pks.every(Boolean) ? String(pks.reduce((a, p) => a + Number(p), 0)) : null
    const n = read.containers.length
    if (!totalPk && read.packages && n > 1 && (Number(read.packages) < n || (sum && read.packages !== sum && read.packages === pks[0]))) read.packages = sum
    if (!read.packages) read.packages = sum ?? (n > 1 ? null : firstPkgs)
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
  // 18 Dec: the whole BL as read, and every number on it, so a weight or a detail printed anywhere is found
  read._text = lines.map((l) => l.text).join('\n').slice(0, 40000)
  read._v = READER_VERSION
  { const lk = layoutKeyOf(lines); read._layout_key = lk.key; read._layout_name = lk.name }
  read._layout = lines.map((l) => `${Math.round(l.y)}|${l.cells.map((c) => `${Math.round(c.x)}:${c.text}`).join('\t')}`).join('\n').slice(0, 60000)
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
  // 18 Dec: symbol-font characters (U+F020-U+F07E, the MSC rider's "blank" spaces) are their plain ASCII letters
  const plainStr = (v: string) => v.replace(/[\uF020-\uF07E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xF000))
  const items = raw.map((i) => ({ ...i, str: i.str ? plainStr(i.str) : i.str })).filter((i) => i.str && i.str.trim() && i.transform)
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
