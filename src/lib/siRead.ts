import { blockByLabel, byLabel, iso6346Ok, parseBl, weightNum, type BlField, type Line } from './blParse.ts'
import { mergeBoxes, numOf, packagesInText, weightText, withPackages } from './pdf/klBlChecks.ts'
import type { BlBox, BlTextKey } from './pdf/klBlEdits'

/**
 * The customer's shipping instructions (SI) beside our BL (the owner, 26 Dec, SQL 3741). The ERP's own BL reader finds the boxes; this file says, box by box, whether the BL has the
 * same: same, differs, or could not be read. It is strict on purpose: capitals, spaces, commas and the short forms of a company's name are no difference, a changed digit always is,
 * and what was not read is never called the same. Nothing is filled in here; it only says which text a press would put on the BL. Pure, so tests run it with plain node.
 */
/** Raise by one when the reading changes: every SI is then read again. */
export const SI_READER = 1
export interface SiBox { no: string; seal: string | null; type: string | null; pkgs: string | null; gross: string | null; /** the check digit agrees */ valid: boolean }
export interface SiRead {
  shipper: string | null; consignee: string | null; notify: string | null; vessel: string | null; voyage: string | null; pol: string | null; pod: string | null; final: string | null
  goods: string | null; packages: string | null; hs: string[]; gross: string | null; net: string | null; measurement: string | null; freight: 'PREPAID' | 'COLLECT' | null; blType: string | null; boxes: SiBox[]
}

const MORE: Partial<Record<BlField, string[]>> = {
  shipper: ['SHIPPER NAME AND ADDRESS', 'SHIPPER NAME & ADDRESS', 'CONSIGNOR'], consignee: ['CONSIGNEE NAME AND ADDRESS', 'CONSIGNEE NAME & ADDRESS'], notify_party: ['NOTIFY PARTY NAME AND ADDRESS', '1ST NOTIFY PARTY', 'FIRST NOTIFY PARTY', 'NOTIFY PARTY 1'],
  vessel: ['VESSEL / VOYAGE', 'VESSEL/VOYAGE', 'VESSEL & VOYAGE', 'VSL/VOY'], pol: ['LOAD PORT'], pod: ['PORT OF DELIVERY'], packages: ['TOTAL NO. OF PACKAGES', 'TOTAL NUMBER OF PACKAGES', 'TOTAL PKGS'],
}
const UNIT = '(KGS?|KILOS|MTS?|TONS?|TONNES)'
/** A number that reads one way only; "26.100" can be 26100 or 26.1, so it is not read. */
export function exact(text: string | null | undefined, small = false): number | null {
  const m = new RegExp(`(\\d[\\d.,]*\\d|\\d)\\s*(?:${UNIT}\\b)?`, 'i').exec(String(text ?? '')), t = m?.[1]
  if (!m || !t) return null
  const tons = /^(MTS?|TONS?|TONNES)$/i.test(m[2] ?? '')
  if (!small && !tons && /^\d{1,3}\.\d{3}$/.test(t)) return null
  const n = weightNum(t)
  return n === null ? null : Math.round(n * (tons ? 1000 : 1) * 1000) / 1000
}
const KIND = 'PACKAGES?|PKGS?|CARTONS?|CTNS?|BAGS?|BALES?|BUNDLES?|DRUMS?|PALLETS?|PIECES|PCS|ROLLS?|CASES?|BOXES|CRATES?|SACKS?|BARRELS?|COILS?|BLOCKS?|SLABS?|JUMBO BAGS?'
/** Lines of a goods box that are not the goods: how many, how packed, the clauses, the codes, the weights. */
const NOT_GOODS = new RegExp(`^\\s*(\\d[\\d,]*\\s*(X\\s*)?(${KIND})\\s*\\.?$|\\(?\\s*(SAID TO CONTAIN|S\\.?T\\.?C\\.?)\\s*:?\\)?$|SHIPPER.{0,3}S\\b.*(LOAD|STOW|COUNT)|.*\\bCONTAINER/S$|H\\.?\\s?S\\.?N?\\s*(CODE|NO)|FREIGHT\\s*(IS\\s*)?(PREPAID|COLLECT)|(GROSS|NET|NETT|TARE)\\b.*\\d|TOTAL\\b.*\\d|MEASUREMENT\\b.*\\d|[\\d.,]+\\s*(KGS?|CBM|M3|MTS?)$)`, 'i')
const CLAUSE = /\bFREE DAYS\b|\bCARRIER OR ITS AGENT\b|\bNOT RESPONSIBLE\b|\bCLEAN ON BOARD\b/i
/** Where the goods themselves stand in the BL's goods column: [first line, the line after the last]. */
export function goodsSpan(lines: string[]): [number, number] {
  let a = lines.findIndex((l) => l.trim() && !NOT_GOODS.test(l) && !CLAUSE.test(l))
  if (a < 0) a = lines.length
  let b = a
  for (let i = a; i < lines.length && !CLAUSE.test(lines[i]) && !/^\s*H\.?\s?S\.?N?\s*(CODE|NO)/i.test(lines[i]); i++) if (lines[i].trim() && !NOT_GOODS.test(lines[i])) b = i + 1
  return [a, b]
}
const goodsIn = (text: string): string => { const l = text.split('\n'), [a, b] = goodsSpan(l); return l.slice(a, b).filter((x) => x.trim() && !NOT_GOODS.test(x)).map((x) => x.trim()).join('\n') }
export function hsCodes(text: string): string[] {
  const out = new Set<string>()
  for (const l of text.split('\n')) {
    const m = /\bH\.?\s?S\.?\s?N?\.?\s*(?:CODES?|NOS?\.?|NUMBERS?)?\s*[:#.\-]*\s*(?=\d)/i.exec(l)
    if (m) for (const c of l.slice(m.index + m[0].length).matchAll(/\d{4}(?:[. ]?\d{2}){1,3}(?!\d)/g)) out.add(c[0].replace(/\D/g, ''))
  }
  return [...out]
}

type Col = 'no' | 'seal' | 'type' | 'pkgs' | 'gross' | 'skip'
const COLS: [Col, RegExp][] = [['skip', /\bNET\b|\bTARE\b|\bVGM\b|MEASURE|CBM|\bM3\b|VOLUME/i], ['no', /CONT(AINER|R)?\b.*(NO|NUM|#)|^CONTAINERS?$|^CNTR/i], ['seal', /SEAL/i], ['pkgs', /PACK|PKG|CARTON|CTN|QTY|BAGS/i], ['gross', /GROSS|WEIGHT|\bWT\b|KGS/i], ['type', /TYPE|SIZE/i]]
const width = (t: string) => t.length * 4.5
const BOX_NO = /\b([A-Z]{3}[UJZ])[\s-]?(\d{6})[\s-]?(\d)\b/i
const heads = (l: Line) => l.cells.map((c) => ({ k: COLS.find(([, re]) => re.test(c.text))?.[0], x: c.x, mid: c.x + width(c.text) / 2, digits: /\d{4,}/.test(c.text) }))
const isHeads = (h: ReturnType<typeof heads>) => h.some((c) => c.k === 'no') && h.filter((c) => c.k).length >= 2 && !h.some((c) => c.digits)
/** Containers in a table with headings: every figure is taken from the column it stands under. */
export function boxTable(lines: Line[]): SiBox[] {
  const out: SiBox[] = []
  let cols: { k: Col; x: number; mid: number }[] = []
  for (const l of lines) {
    const no = l.cells.map((c) => BOX_NO.exec(c.text)).find(Boolean)
    if (!no) {
      const h = heads(l)
      if (isHeads(h)) cols = h.map((c) => ({ k: c.k ?? 'skip', x: c.x, mid: c.mid }))
      continue
    }
    if (cols.length < 2) continue
    const got: Partial<Record<Col, string>> = {}
    for (const c of l.cells) {
      const mid = c.x + width(c.text) / 2, at = [...cols].sort((a, b) => Math.min(Math.abs(a.x - c.x), Math.abs(a.mid - mid)) - Math.min(Math.abs(b.x - c.x), Math.abs(b.mid - mid)))[0]
      got[at.k] = got[at.k] ? `${got[at.k]} ${c.text}` : c.text
    }
    const id = (no[1] + no[2] + no[3]).toUpperCase(), g = exact(got.gross), p = got.pkgs ? /^\s*(\d[\d,]*)(?!\s*[.\d])/.exec(got.pkgs)?.[1] : null
    out.push({ no: id, seal: /^[A-Z0-9/-]{4,20}$/i.test((got.seal ?? '').trim()) ? got.seal!.trim().toUpperCase() : null, type: got.type?.trim().toUpperCase() || null, pkgs: p?.replace(/,/g, '') ?? null, gross: g ? String(g) : null, valid: iso6346Ok(id) })
  }
  return out
}

/** Reads the lines of an SI, however they were made: the text of a PDF, OCR of a scan, a Word form or an Excel sheet. */
export function readSi(lines: Line[]): SiRead {
  const { read } = parseBl(lines, MORE), front = lines.filter((l) => l.y > -20000), all = lines.map((l) => l.text).join('\n')
  const party = (block: string | null | undefined, one: string | null | undefined, labels: string[]) => {
    const t = (block ?? one ?? '').split('\n').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n')
    if (t) return t
    // "TO ORDER" on its own: the reader takes it for the heading's small print
    for (const [i, l] of front.entries()) if (l.cells.some((c) => labels.some((h) => c.text.toUpperCase().startsWith(h)))) for (const n of [l, ...front.slice(i + 1, i + 3)]) { const o = /(?:^|:\s*)(TO (?:THE )?ORDER(?: OF [A-Z ]+)?)\s*$/i.exec(n.text.trim()); if (o) return o[1].toUpperCase() }
    return null
  }
  // the totals stand outside the table of containers: under its headings is one container's figure
  const outside = front.filter((l) => !l.cells.some((c) => BOX_NO.test(c.text)) && !isHeads(heads(l)))
  const label = (...l: string[]) => byLabel(outside, l)?.value ?? null
  const pick = (labels: string[], small = false) => { for (const l of labels) { const v = label(l), n = v && /\d/.test(v) ? exact(v, small) : null; if (n) return String(n) } return null }
  const table = new Map(boxTable(lines).map((b) => [b.no, b]))
  const boxes: SiBox[] = read.containers.map((c) => {
    const t = table.get(c.no), wt = (v?: string | null) => (v && Number(v) >= 500 ? v : null) // "26.100" reads as 26.1: not read
    // two readings that disagree are no reading
    const one = (a: string | null | undefined, b: string | null | undefined, same: (x: string, y: string) => boolean) => (a && b ? (same(a, b) ? a : null) : a ?? b ?? null)
    return { no: c.no, valid: c.valid !== false, seal: one(t?.seal, c.seal, (a, b) => tight(a) === tight(b)), type: t?.type ?? c.type ?? null, pkgs: one(t?.pkgs, t ? null : c.packages, (a, b) => a === b), gross: one(t?.gross, wt(c.gross_kg), (a, b) => Number(a) === Number(b)) }
  })
  for (const b of table.values()) if (!boxes.some((x) => x.no === b.no)) boxes.push(b)
  const block = blockByLabel(front, ['DESCRIPTION OF GOODS', 'GOODS DESCRIPTION', 'DESCRIPTION OF CARGO', 'CARGO DESCRIPTION', 'COMMODITY', 'DESCRIPTION'])
  const goods = goodsIn((block ?? '').replace(new RegExp(`^\\s*\\d[\\d,]*\\s*(?:${KIND})\\s+(?:OF\\s+)?`, 'gim'), '')) || read.commodity || null
  const counts = [...new Set(outside.flatMap((l) => l.cells).map((c) => new RegExp(`^\\W*(?:TOTAL\\W*)?(\\d[\\d,]*)\\s*(?:X\\s*)?(?:${KIND})\\b`, 'i').exec(c.text)?.[1].replace(/,/g, '')).filter(Boolean))] as string[]
  const packs = boxes.length && boxes.every((b) => b.pkgs) ? String(boxes.reduce((a, b) => a + Number(b.pkgs), 0)) : null
  const hs = hsCodes(all), hsBox = label('HS CODE', 'HSN CODE', 'H.S. CODE', 'HS CODES', 'H.S.CODE')
  if (!hs.length && hsBox) hs.push(...hsCodes(`HS CODE ${hsBox}`))
  const type = (label('TYPE OF BL REQUIRED', 'TYPE OF BL', 'TYPE OF B/L', 'BL TYPE', 'B/L TYPE', 'BL RELEASE', 'RELEASE TYPE', 'MODE OF RELEASE', 'BL REQUIRED') ?? '').toUpperCase()
  const types = [/TELEX|SURRENDER/, /SEA ?WAY/, /EXPRESS/, /ORIGINAL/].map((re, i) => (re.test(type) ? ['Surrender', 'Seaway', 'Express', 'Original'][i] : null)).filter(Boolean)
  // "VESSEL / VOYAGE" as one heading is found for both
  const [ship, trip] = read.vessel?.includes('/') && (!read.voyage || read.voyage === read.vessel) ? [read.vessel.slice(0, read.vessel.indexOf('/')).trim(), read.vessel.slice(read.vessel.indexOf('/') + 1).trim()] : [read.vessel, read.voyage]
  const shut = /\b(KGS?|CBM|WEIGHT)\b/i
  return {
    shipper: party(read.shipper_block, read.shipper, ['SHIPPER', 'CONSIGNOR']), consignee: party(read.consignee_block, read.consignee, ['CONSIGNEE']), notify: party(read.notify_block, read.notify_party, ['NOTIFY']),
    vessel: ship && !shut.test(ship) ? ship : null, voyage: trip || null, pol: read.pol ?? null, pod: read.pod ?? null, final: read.fpod ?? null,
    goods, packages: counts.length === 1 ? counts[0] : packs ?? (counts.length ? null : read.packages ?? null), hs,
    gross: pick(['TOTAL GROSS WEIGHT', 'GROSS WEIGHT', 'GROSS WT', 'G.W.']) ?? (Number(read.gross_weight_kg ?? 0) >= 500 ? read.gross_weight_kg! : null),
    net: pick(['TOTAL NET WEIGHT', 'NET WEIGHT', 'NETT WEIGHT', 'NET WT', 'N.W.']) ?? (Number(read.net_weight_kg ?? 0) >= 500 ? read.net_weight_kg! : null),
    measurement: pick(['TOTAL MEASUREMENT', 'MEASUREMENT', 'TOTAL VOLUME', 'VOLUME', 'CBM'], true),
    freight: read.freight_terms ? (read.freight_terms.toUpperCase() as 'PREPAID' | 'COLLECT') : null, blType: types.length === 1 ? types[0]! : null, boxes,
  }
}

const tight = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')
const SHORT: Record<string, string> = { PRIVATE: 'PVT', LIMITED: 'LTD', COMPANY: 'CO', CORPORATION: 'CORP', INCORPORATED: 'INC' }
/** Two texts are the same when only capitals, spaces, commas or the short form of PRIVATE LIMITED and the like tell them apart. What stands between two digits stays. */
export function sameKey(s: string): string {
  return s.toUpperCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' AND ').replace(/\b([A-Z])\.(?=[A-Z]\b)/g, '$1')
    .replace(/(\d),(?=\d)/g, '$1').replace(/(\d)\s*([./\\-])\s*(?=\d)/g, '$1_').replace(/[^A-Z0-9_]+/g, ' ').trim().split(' ').map((w) => SHORT[w] ?? w).join('')
}
const COUNTRY = new Set(['INDIA', 'UAE', 'UNITEDARABEMIRATES', 'OMAN', 'QATAR', 'KUWAIT', 'BAHRAIN', 'SAUDIARABIA', 'KSA', 'IRAQ', 'IRAN', 'EGYPT', 'TURKEY', 'TURKIYE', 'CHINA', 'PRCHINA', 'HONGKONG', 'SINGAPORE', 'MALAYSIA', 'THAILAND', 'VIETNAM', 'INDONESIA', 'PHILIPPINES', 'JAPAN', 'KOREA', 'SOUTHKOREA', 'TAIWAN', 'BANGLADESH', 'SRILANKA', 'PAKISTAN', 'NEPAL', 'KENYA', 'TANZANIA', 'UGANDA', 'SOUTHAFRICA', 'MOZAMBIQUE', 'NIGERIA', 'GHANA', 'DJIBOUTI', 'SUDAN', 'JORDAN', 'ISRAEL', 'LEBANON', 'ITALY', 'SPAIN', 'PORTUGAL', 'FRANCE', 'GERMANY', 'NETHERLANDS', 'BELGIUM', 'GREECE', 'POLAND', 'UK', 'UNITEDKINGDOM', 'USA', 'UNITEDSTATES', 'CANADA', 'MEXICO', 'BRAZIL', 'ARGENTINA', 'CHILE', 'AUSTRALIA', 'NEWZEALAND', 'RUSSIA', 'UKRAINE', 'ROMANIA', 'MOROCCO', 'ALGERIA', 'TUNISIA', 'LIBYA', 'YEMEN', 'MAURITIUS', 'MALDIVES', 'MYANMAR', 'CAMBODIA'])
/** The same port, also when one of the two adds its country: "JEBEL ALI, UAE". */
export function samePort(a: string, b: string): boolean {
  const k = sameKey(a), l = sameKey(b)
  if (k === l) return true
  const [long, short] = k.length > l.length ? [k, l] : [l, k]
  return !!short && long.startsWith(short) && COUNTRY.has(long.slice(short.length))
}
const typeKey = (t: string) => { const k = t.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/FT|FEET/, ''); return k.replace(/(HQ|HIGHCUBE)/, 'HC').replace(/(GP|DV|DC|ST|STD|DRY|HD)$/, 'GP').replace(/^(45G1)$/, '40HC').replace(/^(22G1)$/, '20GP').replace(/^(42G1)$/, '40GP') }

/** The words of a text, and whether the other side has them too: so that the eye finds "WAREHOUSE 9" at once. */
export function wordsAgainst(a: string, b: string): { word: string; other: boolean }[] {
  const has = new Set(b.split(/[\s,]+/).map(sameKey))
  return a.split(/\s+/).filter(Boolean).map((word) => ({ word, other: !!b.trim() && !has.has(sameKey(word)) }))
}
export type SiState = 'same' | 'differs' | 'unread'
/** What one press puts on the BL, through the maker's own typing. */
export type SiUse = { text: BlTextKey; value: string } | { boxes: BlBox[] } | { type: string }
export interface SiItem { key: string; name: string; state: SiState; si: string; bl: string; use?: SiUse; /** changed on the booking, not on the BL */ booking?: boolean }
export interface BlSide { val: (k: BlTextKey) => string; boxes: BlBox[]; blType: string; freightTerms: string | null | undefined }

const said = (n: string | null) => (n ? weightText(Number(n)) : '')
export function compareSi(si: SiRead, bl: BlSide): SiItem[] {
  const out: SiItem[] = []
  const add = (key: string, name: string, s: string | null, b: string, same: (a: string, b: string) => boolean, more: Partial<SiItem> = {}) => {
    if (!s && !b.trim()) return // neither says anything
    out.push({ key, name, state: !s ? 'unread' : b.trim() && same(s, b) ? 'same' : 'differs', si: s ?? '', bl: b, ...(s ? more : {}) })
  }
  const text = (a: string, b: string) => sameKey(a) === sameKey(b), put = (k: BlTextKey, value: string | null): Partial<SiItem> => (value ? { use: { text: k, value } } : {})
  const n = (a: string, b: string) => numOf(a) !== null && numOf(a) === numOf(b)
  add('shipper', 'Shipper', si.shipper, bl.val('consignor'), text, put('consignor', si.shipper))
  add('consignee', 'Consignee', si.consignee, bl.val('consignee'), text, put('consignee', si.consignee))
  const asConsignee = !!si.notify && /^\s*SAME AS (THE )?CONSIGNEE\W*$/i.test(si.notify)
  add('notify', 'Notify party', si.notify, bl.val('notifyAddress'), (a, b) => text(a, b) || (asConsignee && text(bl.val('consignee'), b)), put('notifyAddress', si.notify))
  if (si.vessel) {
    const v = si.voyage ? `${si.vessel} / ${si.voyage}` : si.vessel, b = bl.val('vesselVoyage')
    add('vessel', 'Vessel and voyage', v, b, (a) => text(a, si.voyage ? b : b.split('/')[0]), put('vesselVoyage', si.voyage ? v : `${si.vessel}${b.includes('/') ? ` / ${b.split('/').slice(1).join('/').trim()}` : ''}`))
  }
  add('pol', 'Port of loading', si.pol, bl.val('portOfLoading'), samePort, put('portOfLoading', si.pol))
  add('pod', 'Port of discharge', si.pod, bl.val('portOfDischarge'), samePort, put('portOfDischarge', si.pod))
  if (si.final) add('final', 'Final port of delivery', si.final, bl.val('finalPort') || bl.val('portOfDischarge'), samePort, put('finalPort', si.final))
  boxItems(si, bl.boxes, out)
  const desc = bl.val('description'), typed = packagesInText(desc), sum = bl.boxes.reduce((a, b) => a + (numOf(b.pkgs) ?? 0), 0), packs = typed ?? (sum || null)
  add('packages', 'Packages', si.packages, packs === null ? '' : String(packs), n, typed !== null && si.packages ? put('description', withPackages(desc, Number(si.packages))) : {})
  const lines = desc.split('\n'), [a, b] = goodsSpan(lines)
  add('goods', 'Description of goods', si.goods, goodsIn(desc), text, si.goods ? put('description', [...lines.slice(0, a), ...si.goods.split('\n'), ...lines.slice(b)].join('\n')) : {})
  const ours = hsCodes(desc), hsSame = () => [...si.hs].sort().join() === [...ours].sort().join()
  const hsAt = lines.findIndex((l) => hsCodes(l).length > 0), rest = lines.filter((l) => !hsCodes(l).length), hsNew = si.hs.map((h) => `HS CODE- ${h}`)
  add('hs', 'HS code', si.hs.join(', ') || null, ours.join(', '), hsSame, put('description', [...rest.slice(0, hsAt < 0 ? b : hsAt), ...hsNew, ...rest.slice(hsAt < 0 ? b : hsAt)].join('\n')))
  add('gross', 'Gross weight', said(si.gross) || null, bl.val('grossWeight'), n, put('grossWeight', said(si.gross)))
  add('net', 'Net weight', said(si.net) || null, bl.val('netWeight'), n, put('netWeight', said(si.net)))
  add('measurement', 'Measurement', si.measurement, bl.val('measurement'), n, put('measurement', si.measurement))
  add('freight', 'Freight terms', si.freight, (bl.freightTerms ?? '').toUpperCase(), text, { booking: true })
  if (si.blType || bl.blType !== 'Draft') add('type', 'BL type', si.blType, bl.blType === 'Draft' ? 'Not chosen' : bl.blType, text, si.blType ? { use: { type: si.blType } } : {})
  return out
}

/** The containers: one line when all of them agree, else one line for each that does not. */
function boxItems(si: SiRead, ours: BlBox[], out: SiItem[]) {
  const mine = ours.filter((b) => b.no.trim()), good = si.boxes.filter((b) => b.valid), key = (no: string) => tight(no)
  const list = (n: number) => `${n} container${n === 1 ? '' : 's'}`
  if (!good.length) { out.push({ key: 'boxes', name: 'Containers and seals', state: 'unread', si: '', bl: list(mine.length) }); return }
  const items: SiItem[] = []
  for (const s of si.boxes) {
    const name = `Container ${s.no}`, k = `box:${s.no}`, b = mine.find((x) => key(x.no) === s.no)
    const says = [s.type, s.seal && `seal ${s.seal}`, s.gross && `${weightText(Number(s.gross))} kg`, s.pkgs && `${s.pkgs} packages`].filter(Boolean).join(', ')
    if (!s.valid) { items.push({ key: k, name, state: 'unread', si: s.no, bl: '' }); continue }
    if (!b) { items.push({ key: k, name, state: 'differs', si: says || 'On the SI', bl: '', use: { boxes: mergeBoxes(ours, [{ no: s.no, sizeType: s.type ?? '', seal: s.seal ?? '', gross: s.gross ? Number(s.gross).toFixed(3) : '', pkgs: s.pkgs ?? '' }]) } }); continue }
    const bad: [string, string, Partial<BlBox>][] = []
    if (s.seal && tight(s.seal) !== tight(b.seal)) bad.push([`seal ${s.seal}`, b.seal ? `seal ${b.seal}` : 'no seal', { seal: s.seal }])
    if (s.type && typeKey(s.type) !== typeKey(b.sizeType)) bad.push([s.type, b.sizeType || 'no type', { sizeType: s.type }])
    if (s.gross && Number(s.gross) !== numOf(b.gross)) bad.push([`${weightText(Number(s.gross))} kg`, b.gross ? `${weightText(numOf(b.gross) ?? 0)} kg` : 'no weight', { gross: Number(s.gross).toFixed(3) }])
    if (s.pkgs && Number(s.pkgs) !== numOf(b.pkgs)) bad.push([`${s.pkgs} packages`, b.pkgs ? `${b.pkgs} packages` : 'no packages', { pkgs: s.pkgs }])
    if (bad.length) items.push({ key: k, name, state: 'differs', si: bad.map((x) => x[0]).join(', '), bl: bad.map((x) => x[1]).join(', '), use: { boxes: ours.map((x) => (x === b ? Object.assign({ ...x }, ...bad.map((y) => y[2])) : x)) } })
    else if (!s.seal) items.push({ key: k, name: `${name}, seal`, state: 'unread', si: '', bl: b.seal })
  }
  for (const b of mine) if (!si.boxes.some((s) => s.no === key(b.no))) items.push({ key: `box:${key(b.no).slice(0, 20)}`, name: `Container ${b.no}`, state: 'differs', si: 'Not on the SI', bl: [b.sizeType, b.seal && `seal ${b.seal}`].filter(Boolean).join(', ') || 'On the BL' })
  if (!items.length) out.push({ key: 'boxes', name: 'Containers and seals', state: 'same', si: list(good.length), bl: list(mine.length) })
  else out.push(...items)
}

export interface SiMark { bl_id: string; box: string; si: string; bl: string; word: string; by: string | null; at: string }
/** "Correct as it is" counts only while both sides still say what they said then. */
export const markOf = (i: SiItem, blId: string, marks: SiMark[]): SiMark | undefined => marks.find((m) => m.bl_id === blId && m.box === i.key && m.si === i.si && m.bl === i.bl)
/** What still differs, what was looked at and is right, and what could not be read. */
export function siSum(items: SiItem[], blId: string, marks: SiMark[]) {
  const differs = items.filter((i) => i.state === 'differs')
  return { open: differs.filter((i) => !markOf(i, blId, marks)), settled: differs.filter((i) => markOf(i, blId, marks)), unread: items.filter((i) => i.state === 'unread'), same: items.filter((i) => i.state === 'same') }
}
export type SiSum = ReturnType<typeof siSum>
/** "3 differences with the SI: Shipper, Gross weight, Net weight" */
export function siLine(s: SiSum): string {
  const names = (l: SiItem[]) => { const n = l.map((i) => i.name); return n.length > 5 ? `${n.slice(0, 4).join(', ')} and ${n.length - 4} more` : n.join(', ') }
  const unread = s.unread.length ? ` Could not be read, please look: ${names(s.unread)}.` : ''
  if (s.open.length) return `${s.open.length} difference${s.open.length === 1 ? '' : 's'} with the SI: ${names(s.open)}.${unread}`
  if (!s.same.length && !s.settled.length) return `The SI could not be read. Compare it by eye.`
  return `${s.settled.length ? 'Nothing else differs from the SI' : 'Nothing differs from the SI'}.${unread}`
}
