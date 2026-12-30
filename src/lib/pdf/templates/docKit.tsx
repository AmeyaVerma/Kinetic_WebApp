import { Image, Text, View } from '@react-pdf/renderer'
import { createContext, useContext, type ReactNode } from 'react'
import type { Fonts } from './InvoiceDocument'
import { FitText } from '../components/FitText'
import { measure, type FontKind } from './fitText'
import { balancedLines } from '../kinetic/klKit'

/**
 * Building blocks for the two RKS documents (Cargo Arrival Notice, Freight Certificate), translated from the approved
 * HTML/CSS (docs/rks/documents/doc.css). CSS pixels are converted to PDF points (x 0.75). The page is A4 with the margins of
 * the source (9 / 13 / 8 / 13 mm). The letterhead and the footer are `fixed`, so a document that runs onto a second page
 * repeats them.
 */
export const C = { blue: '#1847a8', navy: '#12305f', orange: '#e8501d', line: '#c9d3e3', soft: '#eef3fb', muted: '#5d6b82', ink: '#1c2430', hl: '#fff7e0' }
export const px = (n: number) => n * 0.75
/** The approved formats are set in Segoe UI; Inter is about 7% wider, so sizes are scaled down to keep the same line breaks. */
export const sz = (n: number) => Math.round(n * 0.93 * 100) / 100
/** The source sets line-height 1.32 on the ORIGINAL font size; with scaled glyphs the multiplier is raised so every line box keeps its original height. */
export const LH = 1.345
export const MM = 72 / 25.4
export const PAGE_PAD = { paddingTop: 9 * MM, paddingBottom: 8 * MM + 14, paddingLeft: 13 * MM, paddingRight: 13 * MM }
/**
 * Width of the page between the margins, in points: A4 portrait by default. A landscape document wraps its page in
 * <ContentW.Provider value={CW_LANDSCAPE}>. Every block below works out the width of its boxes from it, so a long value
 * wraps (or, in a figure column, shrinks) inside its own box instead of running over the next one.
 */
export const CW = 595.28 - 26 * MM
export const CW_LANDSCAPE = 841.89 - 26 * MM
export const ContentW = createContext(CW)
/** Width of the text inside one cell of a Grid of `cols` columns. */
export const cellW = (cols: number, cw = CW) => cw / cols - px(14) - 0.75

export interface CompanyBlock {
  legalName: string
  addressLine: string
  tel: string
  email: string
  website: string
  gstin: string
  pan: string
  cin: string
  registeredOffice: string
  bankName: string
  bankAccount: string
  bankIfsc: string
  tagline: string
  /** Our Dubai company on papers to agents (SQL 3542): its own tax line in place of GSTIN, PAN and CIN, no tagline, its name when there is no logo. */
  taxLine?: string
  /** Room under the company name, in points. Kinetic's name touched its address line (26 Dec); RKS has none, so its papers stay as they are. */
  nameGap?: number
  /** What stands in the place of a missing logo; RKS when nothing is given. */
  mark?: string
}

export type W = (weight: 400 | 600 | 700) => { fontFamily: string; fontWeight?: 400 | 700 }
export const weightOf = (f: Fonts): W => (w) => (f.inter ? { fontFamily: 'Inter', fontWeight: w === 600 ? 700 : w } : { fontFamily: w === 400 ? f.reg : f.bold })

export function Letterhead({ c, logo, w }: { c: CompanyBlock; logo: string | null; w: W }) {
  const [t1, t2] = (c.tagline || 'Your Cargo. Our Commitment.').split(/(?<=\.)\s+/)
  // the logo column is about 100pt wide (the tagline under the logo), then a 10.5pt gap
  // Kinetic's logo is wide and low (6.78 : 1) and has no tagline under it on its other papers
  const wide = c.mark === 'KINETIC', bw = useContext(ContentW) - (wide ? 163 : 112)
  return (
    <View fixed style={{ flexDirection: 'row', alignItems: 'center', paddingBottom: px(7), borderBottomWidth: px(2.2), borderBottomColor: C.blue, borderBottomStyle: 'solid' }}>
      <View style={{ alignItems: 'center', marginRight: px(14) }}>
        {logo ? <Image src={logo} style={wide ? { height: 22, width: 149, objectFit: 'contain' } : { height: px(40), width: px(40) * (535 / 184) }} /> : c.taxLine !== undefined ? null : <Text style={{ ...w(700), fontSize: sz(16), color: C.blue }}>{c.mark ?? 'RKS'}</Text>}
        {c.taxLine === undefined && !wide && <Text style={{ ...w(700), fontSize: sz(6.6), marginTop: 2 }}>
          <Text style={{ color: C.orange }}>{t1} </Text>
          <Text style={{ color: C.blue }}>{t2 ?? ''}</Text>
        </Text>}
      </View>
      <View style={{ flex: 1, alignItems: 'flex-end' }}>
        <FitText bw={bw} style={{ ...w(700), fontSize: sz(11), color: C.navy, textAlign: 'right', ...(c.taxLine !== undefined ? { marginBottom: 4 } : c.nameGap ? { marginBottom: c.nameGap } : {}) }}>{c.legalName}</FitText>
        {(wide ? balancedLines(c.addressLine, bw, sz(7.6), 'inter') : [c.addressLine]).map((l, i) => <FitText key={i} bw={bw} style={{ ...w(400), fontSize: sz(7.6), color: C.muted, textAlign: 'right' }}>{l}</FitText>)}
        <FitText bw={bw} style={{ ...w(400), fontSize: sz(7.6), color: C.muted, textAlign: 'right' }}>{[c.tel, c.email, c.website].filter(Boolean).join(' · ')}</FitText>
        <FitText bw={bw} style={{ ...w(400), fontSize: sz(7.6), color: C.muted, textAlign: 'right' }}>{c.taxLine ?? [`GSTIN ${c.gstin}`, `PAN ${c.pan}`, `CIN ${c.cin}`].join(' · ')}</FitText>
      </View>
    </View>
  )
}

export function TitleRow({ title, sub, refs, w }: { title: string; sub: string; refs: [string, string][]; w: W }) {
  const tw = useContext(ContentW) - px(250) - px(12)
  const wide = refs.some(([x]) => x.length > 14)
  const vw = px(250) * (wide ? 0.59 : 0.635) - px(16) - 1.5
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: px(10), marginBottom: px(8) }}>
      <View style={{ justifyContent: 'center', flex: 1, paddingRight: px(12) }}>
        <FitText bw={tw} style={{ ...w(700), fontSize: sz(17), color: C.blue, letterSpacing: 0.6, lineHeight: LH }}>{title}</FitText>
        <FitText bw={tw} style={{ ...w(400), fontSize: sz(7.6), color: C.muted, marginTop: 0, lineHeight: LH }}>{sub}</FitText>
      </View>
      <View style={{ width: px(250), borderWidth: 0.75, borderColor: C.line, borderStyle: 'solid', borderRadius: 3, overflow: 'hidden' }}>
        {refs.map(([k, v], i) => (
          <View key={k} style={{ flexDirection: 'row', borderBottomWidth: i === refs.length - 1 ? 0 : 0.75, borderBottomColor: C.line, borderBottomStyle: 'solid' }}>
            <FitText pw={px(250)} style={{ ...w(400), width: wide ? '41%' : '36.5%', backgroundColor: C.soft, color: C.muted, fontSize: sz(7.2), textTransform: 'uppercase', letterSpacing: 0.3, paddingVertical: px(3), paddingHorizontal: px(8) }}>{k}</FitText>
            <FitText bw={vw} style={{ ...w(700), flex: 1, textAlign: 'right', fontSize: sz(8.6), paddingVertical: px(3), paddingHorizontal: px(8) }}>{v}</FitText>
          </View>
        ))}
      </View>
    </View>
  )
}

export function Section({ title, children, w, top = 6 }: { title: string; children: ReactNode; w: W; top?: number }) {
  return (
    <View style={{ marginTop: px(top) }} wrap>
      <Text minPresenceAhead={40} style={{ ...w(700), fontSize: sz(8), textTransform: 'uppercase', letterSpacing: 0.6, color: C.navy, borderLeftWidth: px(3), borderLeftColor: C.orange, borderLeftStyle: 'solid', paddingLeft: px(6), marginBottom: px(3) }}>{title}</Text>
      {children}
    </View>
  )
}

export interface Cell { k: string; v?: string; node?: ReactNode; hl?: boolean; big?: boolean; party?: boolean }

/** A bordered grid of labelled cells (the .grid / .cell blocks): the last column and the last row have no inner border. */
export function Grid({ cols, cells, w }: { cols: number; cells: Cell[]; w: W }) {
  const bw = cellW(cols, useContext(ContentW))
  const rows: Cell[][] = []
  for (let i = 0; i < cells.length; i += cols) rows.push(cells.slice(i, i + cols))
  return (
    <View style={{ borderWidth: 0.75, borderColor: C.line, borderStyle: 'solid', borderRadius: 3, overflow: 'hidden' }}>
      {rows.map((row, ri) => (
        <View key={ri} wrap={false} style={{ flexDirection: 'row' }}>
          {Array.from({ length: cols }).map((_, ci) => {
            const cell = row[ci]
            return (
              <View key={ci} style={{
                width: `${100 / cols}%`, paddingTop: px(3), paddingBottom: px(4), paddingHorizontal: px(7),
                borderRightWidth: ci === cols - 1 ? 0 : 0.75, borderRightColor: C.line, borderRightStyle: 'solid',
                borderBottomWidth: ri === rows.length - 1 ? 0 : 0.75, borderBottomColor: C.line, borderBottomStyle: 'solid',
                backgroundColor: cell?.hl ? C.hl : undefined,
              }}>
                {cell && (
                  <>
                    <FitText bw={bw} style={{ ...w(400), fontSize: sz(6.8), color: C.muted, textTransform: 'uppercase', letterSpacing: 0.3 }}>{cell.k}</FitText>
                    {cell.node ?? <FitText bw={bw} one={cell.big} min={8.6} style={{ ...w(cell.big ? 700 : cell.party ? 700 : 600), fontSize: cell.big ? 11 : 8.6, color: cell.big ? C.navy : C.ink }}>{cell.v}</FitText>}
                  </>
                )}
              </View>
            )
          })}
        </View>
      ))}
    </View>
  )
}

export interface Col { label: string; w: string; right?: boolean }

/**
 * Repeating the column headings on a continuation page. react-pdf has no repeating table head, so the table is laid out
 * twice or more: the first pass records which page every row lands on (`sink`), and the next pass puts the headings
 * before each row that starts a page (`breaks`), until the breaks stop changing.
 */
export interface TableLayout { breaks: number[]; sink?: number[] }
const startsOfPages = (sink: number[]) => sink.map((pg, i) => (i > 0 && pg > sink[i - 1] ? i : -1)).filter((i) => i >= 0)
export async function withRepeatedHeadings<T>(render: (lay: TableLayout) => Promise<T>): Promise<T> {
  let breaks: number[] = []
  let out = await render({ breaks, sink: [] })
  for (let k = 0; k < 4; k++) {
    const sink: number[] = []
    out = await render({ breaks, sink })
    const next = startsOfPages(sink)
    if (next.length === breaks.length && next.every((v, i) => v === breaks[i])) return out
    breaks = next
  }
  return render({ breaks })
}

/**
 * Column widths in points for a table `cw` wide. Each column starts at its share of the width (`Col.w`). A column whose
 * longest word (a booking number, a container number, an amount) is wider than that grows, by up to half its width, and
 * takes the room from columns that have more than their own longest word needs. When everything fits, nothing moves.
 */
export function fitColumns(cols: Col[], rows: string[][], total: string[] | undefined, cw: number, font: FontKind, grow = 1.5): number[] {
  const base = cols.map((c) => (parseFloat(c.w) / 100) * cw), need = columnNeeds(cols, rows, total, font)
  const want = base.map((b, i) => Math.max(0, Math.min(need[i], b * grow) - b))
  const spare = base.map((b, i) => Math.max(0, b - need[i]))
  const W = want.reduce((a, x) => a + x, 0)
  const S = spare.reduce((a, x) => a + x, 0)
  if (W < 0.5 || S < 0.5) return base
  const k = Math.min(1, S / W)
  const give = (W * k) / S
  return base.map((b, i) => b + want[i] * k - spare[i] * give)
}

/** What each column needs to keep its longest word whole, at `sc` times the normal type size. */
export function columnNeeds(cols: Col[], rows: string[][], total: string[] | undefined, font: FontKind, sc = 1): number[] {
  const pad = px(12) * sc + 1
  const words = (v: string) => (v ?? '').split(/\s+/).filter(Boolean)
  const longest = (v: string, size: number, bold: boolean, ls = 0) => Math.max(0, ...words(v).map((x) => measure(x, size, ls, bold, font)))
  return cols.map((c, i) => pad + Math.max(
    longest(c.label.toUpperCase(), 7.2 * sc, true, 0.3),
    ...rows.map((r) => longest(r[i] ?? '', 8.6 * sc, false)),
    total && (total[i] ?? '') && i > 0 ? longest(total[i], 8.6 * sc, true) : 0,
  ))
}

/** How small a wide table is set so that no date, number or heading breaks inside a word: 1 when it fits, else down to 0.68. */
export function tableScale(cols: Col[], rows: string[][], total: string[] | undefined, cw: number, font: FontKind): number {
  for (let sc = 1; sc > 0.68; sc -= 0.02) if (columnNeeds(cols, rows, total, font, sc).reduce((a, x) => a + x, 0) <= cw) return sc
  return 0.68
}

export function Table({ cols, rows, total, w, lay, grow }: { cols: Col[]; rows: string[][]; total?: string[]; w: W; lay?: TableLayout; /** how many times its share a column may grow to keep its longest word whole */ grow?: number }) {
  const cw = useContext(ContentW) - 1.5
  const font: FontKind = w(400).fontFamily === 'Inter' ? 'inter' : 'helv'
  const sc = grow ? tableScale(cols, rows, total, cw, font) : 1
  // set smaller, every column gets what it needs and shares what is left
  const small = sc < 1 ? columnNeeds(cols, rows, total, font, sc) : null, sum = small?.reduce((a, x) => a + x, 0) ?? 1
  const widths = small ? small.map((x) => (x * cw) / sum) : fitColumns(cols, rows, total, cw, font, grow)
  cols = cols.map((c, i) => ({ ...c, w: `${(widths[i] / cw) * 100}%` }))
  // a figure column (right-aligned) keeps its value on one line, shrinking it a little when it is long; any other cell wraps
  const cell = (c: Col, v: string, i: number, bold = false, head = false) => (
    <FitText key={i} pw={cw} one={c.right && !head} min={Math.min(6, 8.6 * sc)} style={{
      ...w(head || bold ? 700 : 400), width: c.w, textAlign: c.right ? 'right' : 'left', fontSize: (head ? 7.2 : 8.6) * sc,
      textTransform: head ? 'uppercase' : undefined, letterSpacing: head ? 0.3 : 0,
      color: head ? '#ffffff' : C.ink, paddingVertical: head ? px(4) : px(3), paddingHorizontal: px(6) * sc,
    }}>{v}</FitText>
  )
  const head = <View style={{ flexDirection: 'row', backgroundColor: C.navy }}>{cols.map((c, i) => cell(c, c.label, i, true, true))}</View>
  return (
    <View style={{ borderWidth: 0.75, borderColor: C.line, borderStyle: 'solid' }}>
      {head}
      {rows.map((r, ri) => (
        <View key={ri} wrap={false}>
          {lay?.breaks.includes(ri) && head}
          <View style={{ flexDirection: 'row', borderTopWidth: 0.75, borderTopColor: C.line, borderTopStyle: 'solid' }}>
            {lay?.sink && <Text style={{ position: 'absolute', fontSize: 1, color: '#ffffff' }} render={({ pageNumber }) => { lay.sink![ri] = pageNumber; return ' ' }} />}
            {cols.map((c, i) => cell(c, r[i] ?? '', i))}
          </View>
        </View>
      ))}
      {total && (
        <View wrap={false} style={{ flexDirection: 'row', backgroundColor: C.soft, borderTopWidth: 0.75, borderTopColor: C.line, borderTopStyle: 'solid' }}>{(() => {
            // a label that has empty cells to its right spans them ("Total: 40 containers")
            let span = 1
            while (span < cols.length && !(total[span] ?? '') && span < 4 && total.slice(1, 4).every((x) => !x)) span++
            const spanW = cols.slice(0, span).reduce((acc, c) => acc + parseFloat(c.w), 0)
            return cols.map((c, i) => (i === 0 ? cell({ ...c, w: spanW + '%' }, total[0] ?? '', i, true) : i < span ? null : cell(c, total[i] ?? '', i, true)))
          })()}</View>
      )}
    </View>
  )
}

export function Footer({ left, right, w }: { left: string; right: string; w: W }) {
  const cw = useContext(ContentW)
  // the page is A4 portrait, or landscape when the content is the landscape width
  const pageH = cw === CW_LANDSCAPE ? 595.28 : 841.89
  // the right part takes what it needs, up to 40% of the width; the left part wraps in the rest, so the two never meet
  const need = measure(`${right} · Page 99 of 99`, sz(6.8), 0, false, w(400).fontFamily === 'Inter' ? 'inter' : 'helv') + 2
  const rw = Math.min(cw * 0.4, need)
  const st = { ...w(400), fontSize: sz(6.8), color: C.muted, maxWidth: rw, textAlign: 'right' as const }
  return (
    <View fixed style={{ position: 'absolute', left: 13 * MM, right: 13 * MM, top: pageH - 8 * MM - 17, borderTopWidth: 0.75, borderTopColor: C.line, borderTopStyle: 'solid', paddingTop: px(3), flexDirection: 'row', justifyContent: 'space-between' }}>
      <FitText bw={cw - rw - 8} style={{ ...w(400), fontSize: sz(6.8), color: C.muted, maxWidth: cw - rw - 8 }}>{left}</FitText>
      {need <= rw ? (
        <Text style={st} render={({ pageNumber, totalPages }) => `${right} · Page ${pageNumber} of ${totalPages}`} />
      ) : (
        // too long for one line: the reference wraps, and the page number goes under it (a page number is only known
        // once the pages are laid out, so it cannot share a wrapping line)
        <View style={{ alignItems: 'flex-end' }}>
          <FitText bw={rw} style={st}>{right}</FitText>
          <Text style={st} render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
        </View>
      )}
    </View>
  )
}

export const note = (w: W) => ({ ...w(400), fontSize: sz(7.4), color: C.muted })

/**
 * A "label ... value" line under a table (opening balance, closing balance and the like): the label wraps on the left, the
 * value stays on the right on one line.
 */
export function KV({ k, v, w, kStyle, vStyle, top = 3 }: { k: string; v: string; w: W; kStyle?: Record<string, unknown>; vStyle?: Record<string, unknown>; top?: number }) {
  const cw = useContext(ContentW)
  const vw = Math.min(cw * 0.4, 160)
  return (
    <View wrap={false} style={{ marginTop: px(top), flexDirection: 'row', justifyContent: 'space-between' }}>
      <FitText bw={cw - vw - 8} fs={sz(8.6)} style={{ ...w(400), flex: 1, paddingRight: 8, ...kStyle }}>{k}</FitText>
      <FitText bw={vw} fs={sz(8.6)} one min={6} style={{ ...w(700), maxWidth: vw, textAlign: 'right', ...vStyle }}>{v}</FitText>
    </View>
  )
}
