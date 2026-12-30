import { qtyText } from '../format'
import { Document, Page, View, Text, Image, pdf } from '@react-pdf/renderer'
import type { Styles } from '@react-pdf/renderer'
import type { ReactNode } from 'react'
import type { Fonts } from './InvoiceDocument'
import { breakWider, fitSize, textWidth, TNUM } from './fitText'
import { firstExactPlan, pdfPageCount } from '../pageFit'

/**
 * The revised RKS formats (17 Dec 2026, Siddharth's PF2627-0006 design): Proforma, Tax Invoice, Purchase Invoice,
 * Credit Note and Debit Note. One layout for all five:
 * - header (logo, title, company, GSTIN, PAN, CIN), party box, details box, an optional reason, the Shipment box with
 *   HBL No. taken from the booking (no BL / AWB), the charge lines, the GST summary, totals, amount in words, the
 *   bank box ("Bank details for remittance") and the terms (bank details never repeated inside the terms);
 * - a long document runs over pages: every page but the last ends with "Carried forward" and the running totals,
 *   every page after the first opens with a header strip and "Brought forward"; summary, totals, bank and terms come
 *   on the last page only. Up to about 8 ordinary lines stay on one page.
 *
 * Pages are cut here, from text widths measured with the font's own character widths, so the carried-forward totals
 * are exact. `rksPdfBlob` cuts them tight first (a document takes only the pages it needs: the 9-line RKS2627056 fits
 * on one page), checks the rendered page count, and only if a page ran over renders again with more room kept spare.
 */

export type RksTax = 'CGST_SGST' | 'IGST' | 'ZERO_RATED_LUT'

export interface RksLine {
  n: number; name: string; sub: string[]; sac: string; qty: number; uom: string
  /** rate in the document currency, or, for a foreign-currency line, `cur` + its own rate and the exchange rate */
  rate: number; cur: string | null; fcRate: number; fx: number
  /** taken off the line, in the document currency (28 Dec); the column prints only when some line has one */
  discount?: number; discountPct?: number | null
  taxable: number; gstRate: number; cgst: number; sgst: number; igst: number; amount: number
}

export interface RksDoc {
  title: string
  sub: string
  watermark: string | null
  /** 22 Dec: not approved yet; its watermark is smaller and clearly visible, on every page */
  hold?: boolean
  company: { legalName: string; addressLines: string[]; gstin: string | null; pan: string | null; cin?: string | null; logoUrl: string | null }
  partyLabel: string
  party: { name: string; address: string; gstin: string | null; state: string | null; stateCode: string | null }
  detailsLabel: string
  details: [string, string][]
  docLabel: string
  docNo: string
  note: string | null
  ship: {
    mode: string; hbl: string; shipper: string; consignee: string; vesselVoyage: string; containers: string; pol: string; pod: string; fpod: string; containerNos: string
    /** RKS sales documents (21 Dec): the booking's POL ETD and POD ETA, already formatted, printed beside POL and POD; blank or missing prints nothing extra */
    polEtd?: string; podEta?: string
  } | null
  taxType: RksTax
  currency: string
  lines: RksLine[]
  /** lines under the table: exchange rate, LUT, money per currency */
  remarks: string[]
  summary: { rate: number; taxable: number; cgst: number; sgst: number; igst: number }[]
  totals: { taxable: number; cgst: number; sgst: number; igst: number; roundOff: number; grand: number }
  totalLabel: string
  chip: string | null
  /** purchase invoices: TDS held back from the vendor (slab name and %), and what is paid after it */
  tds?: { label: string; amount: number; net: number; netLabel: string } | null
  words: string
  bankTitle: string
  /** rows of the bank box; a string prints as one muted line instead (the vendor's bank on a purchase invoice) */
  bank: [string, string][] | string
  terms: string[]
  footLeft: string | null
  /** Width and height of the logo box in the header (Kinetic's wide logo); the RKS box when not set. */
  logoSize?: [number, number] | null
  /** Fedrex (21 Dec): colours in place of the RKS blue (accent = title, rules, table head, totals) */
  palette?: Partial<Record<keyof typeof C, string>>
  /** Fedrex (21 Dec): a box of label/value pairs in place of the Shipment box (a CFS prints its job order: IGM, BL, CHA, vessel) */
  box?: { title: string; rows: [string, string, string, string][] } | null
  /** Fedrex (21 Dec): a small table under the box (the containers with gate-in and storage days) */
  table?: { title: string; cols: { label: string; w: number; right?: boolean }[]; rows: string[][] } | null
  /** Fedrex (26 Dec): a list too long for page 1 (many containers) goes on pages of its own after the last page */
  annex?: RksDoc['table']
  /** 29 Dec (Siddharth): a debit note to an agent, no GST: no SAC, taxable or tax columns, only the total, figures as 1,234,567.00 */
  noTax?: boolean
  /** a box of short lines in two columns in place of the Shipment box (the shipments of a debit note to an agent) */
  list?: { title: string; items: string[] } | null
}

const C = { blue: '#0B45B5', ink: '#1E293B', muted: '#64748B', line: '#E2E8F0', box: '#D5DCE6', tint: '#EEF2F8', words: '#F1F5FB', chip: '#E0E8F6', terms: '#334155', faint: '#8A94A6' }
const PAGE_W = 595.28
const PAGE_H = 841.89
const PAD_X = 36.8
const PAD_TOP = 21
const CW = PAGE_W - PAD_X * 2 // 521.68

const inrText = (n: number) => (Number.isFinite(n) ? n : 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const intl = (n: number) => (Number.isFinite(n) ? n : 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const pct = (n: number) => `${Number(n.toFixed(2))}%`

/** Lines a text takes in `width` points (words are kept whole, so a little slack is added). */
const nLines = (text: string | null | undefined, width: number, size: number, bold = false): number => {
  if (!text) return 0
  return text.split('\n').reduce((a, part) => a + Math.max(1, Math.ceil((textWidth(part, size, 0, bold) * 1.06) / width)), 0)
}

// ---------- column layout ----------
type Col = { key: string; label: string; w: number; right: boolean }
const hasOff = (d: RksDoc) => d.lines.some((l) => (l.discount ?? 0) > 0)
export function columns(d: RksDoc): Col[] {
  if (d.noTax) {
    const c: Col[] = [{ key: 'n', label: '#', w: 17, right: false }, { key: 'name', label: 'Description', w: 0, right: false }, { key: 'qty', label: 'Qty', w: 34, right: true }, { key: 'uom', label: 'UOM', w: 34, right: false },
      { key: 'rate', label: `Rate (${d.currency})`, w: 78, right: true }, { key: 'amount', label: `Total (${d.currency})`, w: 82, right: true }]
    c[1].w = CW - c.reduce((a, x) => a + x.w, 0)
    return c
  }
  const split = d.taxType === 'CGST_SGST'
  const cols: Col[] = [
    { key: 'n', label: '#', w: 17, right: false },
    { key: 'name', label: 'Description', w: 0, right: false },
    { key: 'sac', label: 'SAC', w: 37, right: false },
    { key: 'qty', label: 'Qty', w: 30, right: true },
    { key: 'uom', label: 'UOM', w: 26, right: false },
    { key: 'rate', label: 'Rate', w: 58, right: true },
    ...(hasOff(d) ? [{ key: 'off', label: 'Discount', w: 46, right: true }] : []),
    { key: 'taxable', label: 'Taxable amount', w: 56, right: true },
  ]
  // one GST rate on every line: the rate goes in the amount column's heading and the description gets the % columns' room
  // (they would only repeat the same figure on every row); mixed rates keep a % column per tax
  const rates = new Set(d.lines.map((l) => l.gstRate))
  const one = rates.size === 1 ? d.lines[0].gstRate : null
  if (split && one != null) cols.push({ key: 'cgst', label: `CGST ${pct(one / 2)}`, w: 44, right: true }, { key: 'sgst', label: `SGST ${pct(one / 2)}`, w: 44, right: true })
  else if (split) cols.push({ key: 'cgstp', label: 'CGST %', w: 26, right: true }, { key: 'cgst', label: 'CGST Amount', w: 44, right: true }, { key: 'sgstp', label: 'SGST %', w: 26, right: true }, { key: 'sgst', label: 'SGST Amount', w: 44, right: true })
  else if (one != null) cols.push({ key: 'igst', label: `IGST ${pct(one)}`, w: 54, right: true })
  else cols.push({ key: 'gst', label: 'IGST %', w: 30, right: true }, { key: 'igst', label: 'IGST Amount', w: 54, right: true })
  cols.push({ key: 'amount', label: 'Total', w: 58, right: true })
  const used = cols.reduce((a, c) => a + c.w, 0)
  cols[1].w = CW - used
  return cols
}
const PADH = 3.5

/**
 * The Shipment box rows (label, value, label, value). RKS sales documents (21 Dec) add the booking's POL ETD and POD ETA beside
 * POL and POD ("NHAVA SHEVA, IN · ETD 26/12/2026") instead of a row of their own, so the box stays the same height and an
 * invoice that fitted on one page still does; a missing date leaves the port alone.
 */
function shipRows(s: NonNullable<RksDoc['ship']>): [string, string, string, string][] {
  const withDate = (port: string, tag: string, date: string | undefined) => (date ? [port || '-', `${tag} ${date}`].join(' · ') : port)
  // RKS sales documents (Siddharth 21 Dec, "Replace the FPOD line"): the FPOD line becomes POD ETA, and POD prints the
  // port alone since its date now has a line of its own. Kinetic and purchase invoices (podEta undefined) keep FPOD.
  const rksEta = s.podEta !== undefined
  return [
    ['Mode', s.mode, 'HBL No.', s.hbl], ['Shipper', s.shipper, 'Vessel / voyage', s.vesselVoyage], ['Consignee', s.consignee, 'Containers', s.containers],
    ['POL', withDate(s.pol, 'ETD', s.polEtd), 'POD', rksEta ? s.pod : withDate(s.pod, 'ETA', s.podEta)],
    rksEta ? ['POD ETA', s.podEta || '', 'Container nos.', s.containerNos] : [s.fpod ? 'FPOD' : '', s.fpod, 'Container nos.', s.containerNos],
  ]
}

// ---------- height estimates (points), used to cut pages ----------
const LH = 1.32
/** Row padding, top and bottom: the tight layout (used only when it saves a page) keeps less. */
const ROW_PAD = (tight: boolean) => (tight ? 2.2 : 3.2)
const rowH = (l: RksLine, descW: number, tight = false) => {
  const nameH = nLines(l.name, descW - PADH * 2, 7.6) * 7.6 * LH + l.sub.reduce((a, t) => a + nLines(t, descW - PADH * 2, 6.6) * 6.6 * LH, 0)
  const rateH = l.cur || (l.discount && l.discountPct) ? 7.6 * LH + 6.6 * LH : 7.6 * LH
  return Math.max(nameH, rateH) + ROW_PAD(tight) * 2 + 0.6
}
const CF_H = 19
const HEAD_H = 26
const CONT_FOOT = 34 // continuation footer and its gap
const SAFETY = 14

/** Fedrex container table: title, head row and one row per container (one line each) */
/** rows of a list on a page of its own */
export const ANNEX_ROWS = 46
const annexPages = (d: RksDoc) => (d.annex ? Math.ceil(d.annex.rows.length / ANNEX_ROWS) : 0)
const tableH = (t: NonNullable<RksDoc['table']>) => 7 + 10 + 13 + t.rows.length * (7.2 * LH + 3.6)
function topH(d: RksDoc): number {
  const addr = d.company.addressLines.reduce((a, t) => a + nLines(t, CW, 7.55), 0)
  const header = 46 + 5 + 9.2 * LH + addr * 7.55 * LH + 2 + 12 + 1.2 + 15
  const pw = (CW - 9) / 2 - 16
  const party = 12 + 10 + nLines(d.party.name, pw, 8.4, true) * 8.4 * LH + nLines(d.party.address, pw, 8.4) * 8.4 * LH + (d.party.gstin ? 11 : 0) + (d.party.state ? 11 : 0)
  const det = 12 + 10 + d.details.reduce((a, [, v]) => a + nLines(v, pw - 72, 8.4) * 8.4 * LH + 0.6, 0)
  const note = d.note ? 7 + 10 + nLines(d.note, CW - 18, 8.4) * 8.4 * LH : 0
  let ship = 0
  const boxRows = d.ship ? shipRows(d.ship) : d.box ? d.box.rows : null
  if (boxRows) {
    const vw = (CW - 16 - (d.ship ? 48 : 66) - 66 - 8) / 2
    const rows = boxRows.map(([, l, , r]) => [l, r])
    ship = 7 + 12 + 10 + rows.reduce((a, [l, r]) => a + Math.max(nLines(l || '-', vw, 8.4), nLines(r || '-', vw, 8.4)) * 8.4 * LH + 0.6, 0)
  }
  if (d.table) ship += tableH(d.table)
  if (d.list) ship += 7 + 12 + 10 + Math.ceil(d.list.items.length / 2) * (8.4 * LH + 0.6)
  // measured against rendered PDFs (17 Dec 2026): the parts above add up about 6 pt more than the page takes
  return header + Math.max(party, det, 60) + note + ship + 2
}
const STRIP_H = 30 + 14 + 16 + 4

function lastH(d: RksDoc): number {
  const remarks = d.remarks.reduce((a, t) => a + 4 + nLines(t, CW, 7.6) * 7.6 * LH, 0)
  const lw = CW * 0.512
  const sum = d.taxType === 'ZERO_RATED_LUT' ? 0 : 15 + d.summary.length * 15
  const words = 6 + 10 + nLines(`Amount in words: ${d.words}`, lw - 14, 8.4) * 8.4 * LH
  const bank = typeof d.bank === 'string' ? 6 + 12 + 10 + 11 : 6 + 12 + 10 + d.bank.length * 11.2
  const right = (d.taxType === 'CGST_SGST' ? 4 : 3) * 16.5 + 28 + (d.chip ? 18 : 0) + (d.tds ? 16.5 + 26 : 0)
  const bottom = 6 + Math.max(sum + words + bank, right)
  // + 4: the bottom block renders about 4 pt taller than its parts add up to; 10 is the gap above the terms
  return remarks + bottom + 4 + termsH(d) + 10
}
function termsSplit(d: RksDoc): [number, number] {
  // two columns; the left one takes terms until it holds about half the height
  const colW = (CW - 18) / 2 - 13
  const hs = d.terms.map((t) => nLines(t, colW, 6.2) * 6.2 * 1.4)
  const total = hs.reduce((a, b) => a + b, 0)
  let acc = 0; let k = 0
  while (k < hs.length && acc + hs[k] / 2 <= total / 2) { acc += hs[k]; k++ }
  return [k, Math.max(acc, total - acc)]
}
// heading 8.5 + 3, the terms, the line above the footer (6 + 5), the footer text 8.2 and the 15 pt bottom margin
const termsH = (d: RksDoc) => (d.terms.length ? 11.5 : 0) + termsSplit(d)[1] + 11.6 + 8.2 + 15

/** Room kept spare on each page, from far less than the estimate says is needed to more: `rksPdfBlob` plans with these. */
export const SAFETY_STEPS = [-240, -120, -60, -30, -15, -4, 2, SAFETY, 40]

/** Splits the lines into pages: [start, count] per page. */
export function paginate(d: RksDoc, safety = SAFETY, tight = false): [number, number][] {
  const descW = columns(d)[1].w
  const hs = d.lines.map((l) => rowH(l, descW, tight))
  const avail = PAGE_H - PAD_TOP - safety
  const last = lastH(d)
  const pages: [number, number][] = []
  let start = 0
  for (;;) {
    const p = pages.length + 1
    const top = (p === 1 ? topH(d) : STRIP_H) + HEAD_H + (p > 1 ? CF_H : 0)
    const rem = hs.length - start
    const restH = hs.slice(start).reduce((a, b) => a + b, 0)
    if (top + restH + last <= avail || rem <= 1) { pages.push([start, rem]); break }
    // fill this page, keep at least one line for the last page
    let k = 0; let used = top + CF_H + CONT_FOOT
    while (k < rem - 1 && used + hs[start + k] <= avail) { used += hs[start + k]; k++ }
    if (k === 0) k = 1
    pages.push([start, k]); start += k
    if (pages.length > 60) { pages.push([start, hs.length - start]); break }
  }
  return pages
}

export function RksDocument({ d, f, safety, tight = false }: { d: RksDoc; f: Fonts; safety?: number; tight?: boolean }) {
  // Fedrex (21 Dec): the same layout in another company's colours; RKS passes no palette and keeps its blue
  const P = { ...C, ...(d.palette ?? {}) }
  const w = (weight: 400 | 700 | 800) => (f.inter ? { fontFamily: 'Inter', fontWeight: weight } : { fontFamily: weight === 400 ? f.reg : f.bold })
  type St = Styles[string]
  const T = ({ style, bw, children }: { style: St; bw?: number; children?: ReactNode }) => (
    <Text hyphenationCallback={bw ? breakWider(bw, Number(style.fontSize ?? 8.4), 0, Number(style.fontWeight ?? 400) >= 700) : undefined} style={style}>{children}</Text>
  )
  // amounts and codes: tabular figures (every digit the same width), so the amounts in a column line up digit for digit
  const tn = f.inter ? TNUM : {}
  const fig = (text: string, width: number, size: number, style: St = {}, bold = false) => (
    <T style={{ ...style, ...tn, fontSize: fitSize(text, width, size, 0, bold, 4.5, 'inter', f.inter) }}>{text}</T>
  )
  const split = d.taxType === 'CGST_SGST'
  // dollars are grouped the way the amount in words says them (28 Dec)
  const inr = d.noTax || d.currency !== 'INR' ? intl : inrText
  const cols = columns(d)
  /** the first money column a running total stands in */
  const money0 = cols.findIndex((c) => c.key === 'off' || c.key === 'taxable' || c.key === 'amount')
  const pages = paginate(d, safety, tight)
  const N = pages.length + annexPages(d)
  const box = { borderWidth: 0.7, borderColor: P.box, borderRadius: 4, paddingTop: tight ? 4.5 : 6, paddingBottom: tight ? 4.5 : 6, paddingHorizontal: 8 }
  const gap = tight ? 5 : 7
  const lbl = (t: string) => <T style={{ ...w(700), fontSize: 6.6, letterSpacing: 1.3, color: P.muted, marginBottom: 2.5 }}>{t.toUpperCase()}</T>
  const kv = (k: string, v: string, kw: number, vw: number, key?: string) => (
    <View key={key ?? k} style={{ flexDirection: 'row', marginBottom: 0.6 }}>
      <T style={{ width: kw, ...w(400), fontSize: 8.4, lineHeight: LH, color: P.muted }}>{k}</T>
      <T bw={vw} style={{ flex: 1, ...w(400), fontSize: 8.4, lineHeight: LH }}>{v}</T>
    </View>
  )
  const chipView = (t: string, mt = 0) => (
    <View style={{ backgroundColor: P.chip, borderRadius: 8, paddingVertical: 1.8, paddingHorizontal: 6, marginLeft: 5, marginTop: mt }}>
      <T style={{ ...w(700), fontSize: 6.6, color: P.blue }}>{t}</T>
    </View>
  )

  // running totals for the carried-forward rows
  const sumOf = (from: number, to: number) => d.lines.slice(from, to).reduce((a, l) => ({ off: a.off + (l.discount ?? 0), taxable: a.taxable + l.taxable, cgst: a.cgst + l.cgst, sgst: a.sgst + l.sgst, igst: a.igst + l.igst, amount: a.amount + l.amount }), { off: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, amount: 0 })

  const cell = (c: Col, l: RksLine) => {
    const base = { ...w(400), fontSize: 7.6, lineHeight: LH, color: P.ink, textAlign: c.right ? ('right' as const) : ('left' as const) }
    const iw = c.w - PADH * 2
    switch (c.key) {
      case 'n': return <T style={base}>{String(l.n)}</T>
      case 'name': return (
        <View>
          <T bw={iw} style={base}>{l.name}</T>
          {l.sub.map((t, i) => <T key={i} bw={iw} style={{ ...w(400), fontSize: 6.6, lineHeight: LH, color: P.muted }}>{t}</T>)}
        </View>
      )
      case 'sac': return fig(l.sac, iw, 7.6, base)
      case 'qty': return fig(qtyText(l.qty), iw, 7.6, base)
      case 'uom': return fig(l.uom, iw, 7.6, base)
      case 'rate': return l.cur ? (
        <View>
          {fig(`${l.cur} ${intl(l.fcRate)}`, iw, 7.6, base)}
          {/* Siddharth, 22 Dec: the exchange rate to 2 decimals and always on one line (it shrinks to fit the column, never wraps) */}
          {fig(`Ex. rate ${intl(l.fx)}`, iw, 6.6, { ...w(400), fontSize: 6.6, lineHeight: LH, color: P.muted, textAlign: 'right' })}
        </View>
      ) : fig(inr(l.rate), iw, 7.6, base)
      case 'off': return !l.discount ? <T style={base}>-</T> : l.discountPct ? (
        <View>
          {fig(inr(l.discount), iw, 7.6, base)}
          {fig(pct(l.discountPct), iw, 6.6, { ...w(400), fontSize: 6.6, lineHeight: LH, color: P.muted, textAlign: 'right' })}
        </View>
      ) : fig(inr(l.discount), iw, 7.6, base)
      case 'taxable': return fig(inr(l.taxable), iw, 7.6, base)
      case 'cgstp': case 'sgstp': return fig(pct(l.gstRate / 2), iw, 7.6, base)
      case 'cgst': return fig(inr(l.cgst), iw, 7.6, base)
      case 'sgst': return fig(inr(l.sgst), iw, 7.6, base)
      case 'gst': return <T style={base}>{pct(l.gstRate)}</T>
      case 'igst': return fig(inr(l.igst), iw, 7.6, base)
      case 'amount': return fig(inr(l.amount), iw, 7.6, base)
      default: return null
    }
  }
  const lineRow = (l: RksLine) => (
    <View key={l.n} wrap={false} style={{ flexDirection: 'row', borderBottomWidth: 0.6, borderBottomColor: P.line, paddingTop: ROW_PAD(tight), paddingBottom: ROW_PAD(tight) }}>
      {cols.map((c) => <View key={c.key} style={{ width: c.w, paddingHorizontal: PADH }}>{cell(c, l)}</View>)}
    </View>
  )
  const cfRow = (label: string, upto: number) => {
    const s = sumOf(0, upto)
    const val: Record<string, string> = { off: inr(s.off), taxable: inr(s.taxable), cgst: inr(s.cgst), sgst: inr(s.sgst), igst: inr(s.igst), amount: inr(s.amount) }
    const labelW = cols.slice(1, money0).reduce((a, c) => a + c.w, 0)
    return (
      <View wrap={false} style={{ flexDirection: 'row', backgroundColor: P.tint, paddingVertical: 4 }}>
        <View style={{ width: cols[0].w }} />
        <View style={{ width: labelW, paddingHorizontal: PADH }}><T bw={labelW - 8} style={{ ...w(700), fontSize: 7.6, lineHeight: LH }}>{label}</T></View>
        {cols.slice(money0).map((c) => (
          <View key={c.key} style={{ width: c.w, paddingHorizontal: PADH }}>
            {val[c.key] ? fig(val[c.key], c.w - PADH * 2, 7.6, { ...w(700), lineHeight: LH, textAlign: 'right' }, true) : null}
          </View>
        ))}
      </View>
    )
  }
  const head = (
    <View style={{ flexDirection: 'row', backgroundColor: P.blue, paddingVertical: 4.5, alignItems: 'flex-end' }}>
      {cols.map((c) => (
        <View key={c.key} style={{ width: c.w, paddingHorizontal: PADH }}>
          <T style={{ ...w(700), fontSize: Math.min(7, ...c.label.split(' ').map((wd) => fitSize(wd, c.w - PADH * 2, 7, 0, true, 5.6))), lineHeight: 1.2, color: '#FFFFFF', textAlign: c.right ? 'right' : 'left' }}>{c.label}</T>
        </View>
      ))}
    </View>
  )

  const co = d.company
  const header = (
    <View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <View style={{ width: d.logoSize ? d.logoSize[0] + 20 : 150, height: 46 }}>
          {co.logoUrl ? <Image src={co.logoUrl} style={{ width: d.logoSize ? d.logoSize[0] : 130, height: d.logoSize ? d.logoSize[1] : 46, marginLeft: 4, marginTop: d.logoSize ? (46 - d.logoSize[1]) / 2 : 0, objectFit: 'contain', objectPosition: 'left top' }} /> : null}
        </View>
        <View style={{ alignItems: 'flex-end', paddingTop: 3, width: 300 }}>
          <T bw={300} style={{ ...w(800), fontSize: 19.5, color: P.blue, letterSpacing: 0.4, textAlign: 'right' }}>{d.title}</T>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}>
            <T style={{ ...w(400), fontSize: 7.6, color: P.muted }}>{d.sub}</T>
            {N > 1 ? chipView(`Page 1 of ${N}`) : null}
          </View>
        </View>
      </View>
      <View style={{ marginTop: 5 }}>
        <T bw={CW} style={{ ...w(700), fontSize: 9.2, lineHeight: LH }}>{co.legalName}</T>
        {co.addressLines.map((t, i) => <T key={i} bw={CW} style={{ ...w(400), fontSize: 7.55, lineHeight: LH, color: P.muted, marginTop: i === 0 ? 2 : 0 }}>{t}</T>)}
        <T style={{ ...w(400), fontSize: 7.8, color: P.muted, marginTop: 2.5 }}>
          {co.gstin ? 'GSTIN ' : ''}{co.gstin ? <Text style={{ ...w(700), fontSize: 9, color: P.ink }}>{co.gstin}</Text> : null}{co.gstin && co.pan ? '   ·   ' : ''}{co.pan ? 'PAN ' : ''}{co.pan ? <Text style={{ ...w(700), fontSize: 9, color: P.ink }}>{co.pan}</Text> : null}{co.cin && (co.gstin || co.pan) ? '   ·   ' : ''}{co.cin ? 'CIN ' : ''}{co.cin ? <Text style={{ ...w(700), fontSize: 9, color: P.ink }}>{co.cin}</Text> : null}
        </T>
      </View>
      <View style={{ height: 1.2, backgroundColor: P.blue, marginTop: 7, marginBottom: 8 }} />
    </View>
  )
  const strip = (p: number) => (
    <View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <View style={{ width: d.logoSize ? 130 : 100, height: 29 }}>
          {co.logoUrl ? <Image src={co.logoUrl} style={{ width: d.logoSize ? 118 : 82, height: d.logoSize ? 17.4 : 29, marginLeft: 2, marginTop: d.logoSize ? 6 : 0, objectFit: 'contain', objectPosition: 'left top' }} /> : null}
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <T style={{ ...w(800), fontSize: 13, color: P.blue, letterSpacing: 0.3 }}>{d.title}</T>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 2 }}>
            <T style={{ ...w(400), fontSize: 7.6, color: P.muted }}>{d.docLabel} <Text style={{ ...w(700), color: P.ink }}>{d.docNo}</Text></T>
            {chipView(`Page ${p} of ${N}`)}
          </View>
        </View>
      </View>
      <T bw={CW} style={{ ...w(400), fontSize: 7.4, color: P.muted, marginTop: 4 }}><Text style={{ ...w(700), color: P.ink }}>{co.legalName}</Text>{co.gstin ? `   ·   GSTIN ${co.gstin}` : ''}</T>
      <View style={{ height: 1.2, backgroundColor: P.blue, marginTop: 7, marginBottom: 8 }} />
    </View>
  )
  const tableView = (t: NonNullable<RksDoc['table']>, title: string, rows = t.rows) => (
    <View style={{ marginTop: gap }}>
      {lbl(title)}
      <View style={{ flexDirection: 'row', backgroundColor: P.tint, paddingVertical: 3.4 }}>
        {t.cols.map((c, i) => <T key={i} style={{ width: c.w, flexGrow: c.w ? 0 : 1, paddingHorizontal: 3, ...w(700), fontSize: 6.8, color: P.ink, textAlign: c.right ? 'right' : 'left' }}>{c.label}</T>)}
      </View>
      {rows.map((r, j) => (
        <View key={j} style={{ flexDirection: 'row', paddingVertical: 1.8, borderBottomWidth: 0.6, borderBottomColor: P.line }}>
          {t.cols.map((c, i) => <T key={i} style={{ width: c.w, flexGrow: c.w ? 0 : 1, paddingHorizontal: 3, ...w(400), fontSize: 7.2, lineHeight: LH, textAlign: c.right ? 'right' : 'left' }}>{r[i] ?? ''}</T>)}
        </View>
      ))}
    </View>
  )
  const pw = (CW - 9) / 2
  const boxes = (
    <View>
      <View style={{ flexDirection: 'row' }}>
        <View style={{ ...box, width: pw }}>
          {lbl(d.partyLabel)}
          <T bw={pw - 16} style={{ ...w(700), fontSize: 8.4, lineHeight: LH }}>{d.party.name}</T>
          {d.party.address ? <T bw={pw - 16} style={{ ...w(400), fontSize: 8.4, lineHeight: LH }}>{d.party.address}</T> : null}
          {d.party.gstin ? <T style={{ ...w(400), fontSize: 8.4, lineHeight: LH }}><Text style={{ color: P.muted }}>GSTIN </Text>{d.party.gstin}</T> : null}
          {d.party.state ? <T style={{ ...w(400), fontSize: 8.4, lineHeight: LH }}><Text style={{ color: P.muted }}>State </Text>{d.party.state}{d.party.stateCode ? ` (${d.party.stateCode})` : ''}</T> : null}
        </View>
        <View style={{ ...box, width: pw, marginLeft: 9 }}>
          {lbl(d.detailsLabel)}
          {d.details.map(([k, v]) => kv(k, v, 72, pw - 16 - 72))}
        </View>
      </View>
      {d.note ? (
        <View style={{ backgroundColor: P.words, borderLeftWidth: 2, borderLeftColor: P.blue, borderRadius: 3, paddingVertical: 5, paddingHorizontal: 8, marginTop: gap }}>
          <T bw={CW - 18} style={{ ...w(400), fontSize: 8.4, lineHeight: LH }}><Text style={w(700)}>Reason: </Text>{d.note}</T>
        </View>
      ) : null}
      {d.ship || d.box ? (() => {
        const lw = d.ship ? 48 : 66
        const vw = (CW - 16 - lw - 66 - 8) / 2
        const rows = d.ship ? shipRows(d.ship) : d.box!.rows
        return (
          <View style={{ ...box, marginTop: gap }}>
            {lbl(d.ship ? 'Shipment' : d.box!.title)}
            {rows.map(([a, b, c2, e]) => (
              <View key={a} style={{ flexDirection: 'row', marginBottom: 0.6 }}>
                <T style={{ width: lw, ...w(400), fontSize: 8.4, lineHeight: LH, color: P.muted }}>{a}</T>
                <T bw={vw} style={{ width: vw, marginRight: 4, ...w(400), fontSize: 8.4, lineHeight: LH }}>{b || (a ? '-' : '')}</T>
                <T style={{ width: 66, marginLeft: 4, ...w(400), fontSize: 8.4, lineHeight: LH, color: P.muted }}>{c2}</T>
                <T bw={vw} style={{ flex: 1, ...w(400), fontSize: 8.4, lineHeight: LH }}>{e || '-'}</T>
              </View>
            ))}
          </View>
        )
      })() : null}
      {d.list ? (
        <View style={{ ...box, marginTop: gap }}>
          {lbl(d.list.title)}
          {d.list.items.flatMap((x, i, a) => (i % 2 ? [] : [[x, a[i + 1] ?? '']])).map((pair, i) => (
            <View key={i} style={{ flexDirection: 'row', marginBottom: 0.6 }}>
              {pair.map((x, j) => <View key={j} style={{ width: (CW - 16) / 2 - 2, paddingRight: 6 }}>{x ? fig(x, (CW - 16) / 2 - 10, 8.4, { ...w(400), lineHeight: LH }) : null}</View>)}
            </View>
          ))}
        </View>
      ) : null}
      {d.table ? tableView(d.table, d.table.title) : null}
    </View>
  )

  const [tk] = termsSplit(d)
  const termItem = (t: string, i: number) => (
    <View key={i} wrap={false} style={{ flexDirection: 'row' }}>
      <T style={{ width: 12, ...w(400), fontSize: 6.2, lineHeight: tight ? 1.3 : 1.4, color: P.terms, textAlign: 'right', paddingRight: 3 }}>{`${i + 1}.`}</T>
      <T bw={(CW - 18) / 2 - 13} style={{ flex: 1, ...w(400), fontSize: 6.2, lineHeight: tight ? 1.3 : 1.4, color: P.terms }}>{t}</T>
    </View>
  )
  const lw = CW * 0.512
  const bottom = (
    <View wrap={false}>
      {d.remarks.map((t, i) => <T key={i} bw={CW} style={{ ...w(400), fontSize: 7.6, lineHeight: LH, color: P.muted, marginTop: 4 }}>{t}</T>)}
      <View style={{ flexDirection: 'row', marginTop: 6 }}>
        <View style={{ width: lw }}>
          {d.taxType !== 'ZERO_RATED_LUT' ? (
            <View>
              <View style={{ flexDirection: 'row', backgroundColor: P.tint, paddingVertical: 3.5 }}>
                <T style={{ flex: 1.1, paddingHorizontal: 4, ...w(700), fontSize: 7.3 }}>GST rate</T>
                <T style={{ flex: 1.4, paddingHorizontal: 4, ...w(700), fontSize: 7.3, textAlign: 'right' }}>Taxable amount</T>
                {split ? <><T style={{ flex: 1, paddingHorizontal: 4, ...w(700), fontSize: 7.3, textAlign: 'right' }}>CGST</T><T style={{ flex: 1, paddingHorizontal: 4, ...w(700), fontSize: 7.3, textAlign: 'right' }}>SGST</T></> : <T style={{ flex: 1, paddingHorizontal: 4, ...w(700), fontSize: 7.3, textAlign: 'right' }}>IGST</T>}
              </View>
              {d.summary.map((r) => (
                <View key={r.rate} style={{ flexDirection: 'row', paddingVertical: 3.5, borderBottomWidth: 0.6, borderBottomColor: P.line }}>
                  <T style={{ flex: 1.1, paddingHorizontal: 4, ...w(400), fontSize: 7.3 }}>{pct(r.rate)}{split ? <Text style={{ color: P.muted }}>{`  (${pct(r.rate / 2).replace('%', '')} + ${pct(r.rate / 2).replace('%', '')})`}</Text> : null}</T>
                  <T style={{ flex: 1.4, paddingHorizontal: 4, ...w(400), fontSize: 7.3, textAlign: 'right', ...tn }}>{inr(r.taxable)}</T>
                  {split ? <><T style={{ flex: 1, paddingHorizontal: 4, ...w(400), fontSize: 7.3, textAlign: 'right', ...tn }}>{inr(r.cgst)}</T><T style={{ flex: 1, paddingHorizontal: 4, ...w(400), fontSize: 7.3, textAlign: 'right', ...tn }}>{inr(r.sgst)}</T></> : <T style={{ flex: 1, paddingHorizontal: 4, ...w(400), fontSize: 7.3, textAlign: 'right', ...tn }}>{inr(r.igst)}</T>}
                </View>
              ))}
            </View>
          ) : null}
          <View style={{ backgroundColor: P.words, borderRadius: 3, paddingVertical: 5, paddingHorizontal: 7, marginTop: 6 }}>
            <T bw={lw - 14} style={{ ...w(400), fontSize: 8.4, lineHeight: LH }}><Text style={w(700)}>Amount in words: </Text>{d.words}</T>
          </View>
          <View style={{ ...box, marginTop: 6 }}>
            {lbl(d.bankTitle)}
            {typeof d.bank === 'string'
              ? <T bw={lw - 16} style={{ ...w(400), fontSize: 8.4, color: P.muted }}>{d.bank}</T>
              : d.bank.map(([k, v]) => (
                <View key={k} style={{ flexDirection: 'row' }}>
                  <T style={{ width: 62, ...w(400), fontSize: 8.4, lineHeight: LH, color: P.muted }}>{k}</T>
                  <T bw={lw - 16 - 62} style={{ flex: 1, ...w(700), fontSize: 8.4, lineHeight: LH }}>{v}</T>
                </View>
              ))}
          </View>
        </View>
        {/* paddingRight: the amounts end on the same edge as the table's Total column above */}
        <View style={{ flex: 1, marginLeft: 10, paddingRight: PADH }}>
          {(d.noTax ? [] : [['Taxable amount', d.totals.taxable], ...(split ? [['CGST', d.totals.cgst], ['SGST', d.totals.sgst]] : d.taxType === 'IGST' ? [['IGST', d.totals.igst]] : []), ['Round-off', d.totals.roundOff]] as [string, number][]).map(([k, v]) => (
            <View key={k} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3.1, borderBottomWidth: 0.6, borderBottomColor: P.line }}>
              <T style={{ ...w(400), fontSize: 8.4 }}>{k}</T>
              {fig(inr(v), 140, 8.4, w(700), true)}
            </View>
          ))}
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingTop: 6, paddingBottom: 5 }}>
            <T style={{ ...w(800), fontSize: 11.4, color: P.blue }}>{d.totalLabel}</T>
            {fig(inr(d.totals.grand), 130, 11.4, { ...w(800), color: P.blue }, true)}
          </View>
          {d.tds ? (
            <>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3.1, borderBottomWidth: 0.6, borderBottomColor: P.line, borderTopWidth: 0.6, borderTopColor: P.line }}>
                <T bw={140} style={{ ...w(400), fontSize: 8.4 }}>{`Less TDS: ${d.tds.label}`}</T>
                {fig(`- ${inr(d.tds.amount)}`, 110, 8.4, w(700), true)}
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingTop: 6, paddingBottom: 5 }}>
                <T style={{ ...w(800), fontSize: 11.4, color: P.blue }}>{d.tds.netLabel}</T>
                {fig(inr(d.tds.net), 130, 11.4, { ...w(800), color: P.blue }, true)}
              </View>
            </>
          ) : null}
          {d.chip ? <View style={{ flexDirection: 'row' }}><View style={{ backgroundColor: P.chip, borderRadius: 8, paddingVertical: 2.5, paddingHorizontal: 7 }}><T style={{ ...w(700), fontSize: 6.4, color: P.blue }}>{d.chip}</T></View></View> : null}
        </View>
      </View>
    </View>
  )
  const foot = (
    <View wrap={false} style={{ paddingBottom: 15 }}>
      {d.terms.length > 0 && <T style={{ ...w(700), fontSize: 7, color: P.muted, marginBottom: 3 }}>Terms and conditions</T>}
      <View style={{ flexDirection: 'row' }}>
        <View style={{ width: (CW - 18) / 2 }}>{d.terms.slice(0, tk).map((t, i) => termItem(t, i))}</View>
        <View style={{ width: (CW - 18) / 2, marginLeft: 18 }}>{d.terms.slice(tk).map((t, i) => termItem(t, i + tk))}</View>
      </View>
      <View style={{ borderTopWidth: 0.6, borderTopColor: P.line, marginTop: 6, paddingTop: 5, flexDirection: 'row', justifyContent: 'space-between' }}>
        <T bw={250} style={{ ...w(700), fontSize: 6.8, color: P.faint }}>{d.footLeft ?? ''}</T>
        <T style={{ ...w(700), fontSize: 6.8, color: P.faint, textAlign: 'right' }}>For {titleCase(co.legalName)}</T>
      </View>
    </View>
  )

  return (
    <Document title={`${d.title} ${d.docNo}`}>
      {pages.map(([start, count], i) => {
        const p = i + 1
        const last = p === pages.length
        return (
          <Page key={p} size="A4" style={{ ...w(400), color: P.ink, fontSize: 8.4, paddingTop: PAD_TOP, paddingHorizontal: PAD_X, paddingBottom: last ? 0 : 48, flexDirection: 'column' }}>
            {d.watermark ? (
              <View fixed style={{ position: 'absolute', left: 0, top: 330, width: PAGE_W, alignItems: 'center' }}>
                <Text style={{ ...w(800), fontSize: d.hold ? 58 : 96, color: d.hold ? '#C62828' : P.blue, opacity: d.hold ? 0.13 : 0.045, transform: 'rotate(-32deg)', letterSpacing: 4 }}>{d.watermark}</Text>
              </View>
            ) : null}
            {p === 1 ? <>{header}{boxes}</> : strip(p)}
            <View style={{ marginTop: p === 1 ? 8 : 0 }}>
              {head}
              {p > 1 ? cfRow(`Brought forward from page ${p - 1} (lines 1 to ${start})`, start) : null}
              {d.lines.slice(start, start + count).map(lineRow)}
              {!last ? cfRow(`Carried forward to page ${p + 1} (lines 1 to ${start + count})`, start + count) : null}
            </View>
            {last ? <>{bottom}<View style={{ flexGrow: 1, minHeight: tight ? 4 : 10 }} />{foot}</> : (
              <View fixed style={{ position: 'absolute', left: PAD_X, right: PAD_X, bottom: 15, borderTopWidth: 0.6, borderTopColor: P.line, paddingTop: 5, flexDirection: 'row', justifyContent: 'space-between' }}>
                <T style={{ ...w(700), fontSize: 6.8, color: P.faint }}>{`${d.docLabel} ${d.docNo} · continued on page ${p + 1}`}</T>
                <T style={{ ...w(700), fontSize: 6.8, color: P.faint }}>{`Page ${p} of ${N}`}</T>
              </View>
            )}
          </Page>
        )
      })}
      {d.annex ? Array.from({ length: annexPages(d) }, (_, i) => {
        const p = pages.length + i + 1
        const from = i * ANNEX_ROWS
        const rows = d.annex!.rows.slice(from, from + ANNEX_ROWS)
        return (
          <Page key={`a${i}`} size="A4" style={{ ...w(400), color: P.ink, fontSize: 8.4, paddingTop: PAD_TOP, paddingHorizontal: PAD_X, paddingBottom: 48, flexDirection: 'column' }}>
            {strip(p)}
            {tableView(d.annex!, `${d.annex!.title} ${from + 1} to ${from + rows.length} of ${d.annex!.rows.length}`, rows)}
            <View fixed style={{ position: 'absolute', left: PAD_X, right: PAD_X, bottom: 15, borderTopWidth: 0.6, borderTopColor: P.line, paddingTop: 5, flexDirection: 'row', justifyContent: 'space-between' }}>
              <T style={{ ...w(700), fontSize: 6.8, color: P.faint }}>{`${d.docLabel} ${d.docNo}`}</T>
              <T style={{ ...w(700), fontSize: 6.8, color: P.faint }}>{`Page ${p} of ${N}`}</T>
            </View>
          </Page>
        )
      }) : null}
    </Document>
  )
}

export { pdfPageCount }

/**
 * The PDF of an RKS document on the fewest pages its content fits. Page cuts are planned from estimates, so every
 * candidate is rendered and kept only when the renderer made exactly the pages planned (a page that runs over makes
 * the renderer add one). Candidates go from fewest pages up: first with the normal spacing, then with the tight
 * spacing, so a document never takes an extra page when tighter spacing would hold it.
 */
export async function rksPdfBlob(d: RksDoc, f: Fonts): Promise<Blob> {
  const render = (safety: number, tight: boolean) => pdf(<RksDocument d={d} f={f} safety={safety} tight={tight} />).toBlob()
  return firstExactPlan(pageCandidates(d).map((c) => ({ pages: c.pages + annexPages(d), render: () => render(c.safety, c.tight) })), () => render(40, false))
}

/** Most renders tried before falling back to the roomiest plan. */
const MAX_TRIES = 8
/** The plans to render, fewest pages first; for each page count normal spacing before tight, roomiest cut first. */
export function pageCandidates(d: RksDoc): { safety: number; tight: boolean; pages: number }[] {
  const seen = new Set<string>()
  const out: { safety: number; tight: boolean; pages: number; key: string }[] = []
  for (const tight of [false, true]) {
    // roomiest first, so within one page count the plan with the most room per page comes first
    for (const safety of [...SAFETY_STEPS].reverse()) {
      const plan = paginate(d, safety, tight)
      const key = `${tight}|${JSON.stringify(plan)}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ safety, tight, pages: plan.length, key })
    }
  }
  const most = paginate(d, 40, false).length
  const perGroup = new Map<string, number>()
  return out
    .filter((c) => c.pages <= most)
    .sort((a, b) => a.pages - b.pages || Number(a.tight) - Number(b.tight) || b.safety - a.safety)
    .filter((c) => {
      // at most two cuts per page count and spacing: more rarely fit when the first two ran over
      const g = `${c.pages}|${c.tight}`
      const n = (perGroup.get(g) ?? 0) + 1
      perGroup.set(g, n)
      return n <= 2
    })
    .slice(0, MAX_TRIES)
    .map(({ safety, tight, pages }) => ({ safety, tight, pages }))
}

const KEEP = new Set(['PVT', 'LTD', 'LLP'])
function titleCase(s: string) {
  return s.split(/\s+/).map((wd) => (wd.length <= 3 && !KEEP.has(wd.replace(/[.,]/g, '')) && wd !== 'AND' && wd !== 'OF' ? wd : wd.charAt(0) + wd.slice(1).toLowerCase())).join(' ')
}
