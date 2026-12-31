import { Text, View } from '@react-pdf/renderer'
import { createContext, useContext, type ReactNode } from 'react'
import type { Fonts } from './InvoiceDocument'
import { FitText } from '../components/FitText'
import { measure, type FontKind } from './fitText'
import { P, PaperFoot, PaperGrid, PaperHead, PaperRefs, PaperSection, PaperTitle, look, type Look, type PaperCell } from './paperLook'

/**
 * Building blocks of the RKS papers, the freight papers of both companies, the statements and the agent SOA. They are drawn in the invoice's look
 * (paperLook.tsx); this file only fits it to the props these papers use. A4 with the invoice's margins; the footer repeats on every page.
 */
export const C = { blue: P.blue, navy: P.ink, orange: '#e8501d', line: P.border, soft: P.sumFill, muted: P.label, ink: P.ink, hl: '#fff7e0' }
export const px = (n: number) => n * 0.75
/** The approved formats are set in Segoe UI; Inter is about 7% wider, so sizes are scaled down to keep the same line breaks. */
export const sz = (n: number) => Math.round(n * 0.93 * 100) / 100
/** The source sets line-height 1.32 on the ORIGINAL font size; with scaled glyphs the multiplier is raised so every line box keeps its original height. */
export const LH = 1.345
export const MM = 72 / 25.4
export const PAGE_PAD = { paddingTop: 34.5, paddingBottom: 56, paddingLeft: 13 * MM, paddingRight: 13 * MM }
/**
 * Width of the page between the margins, in points: A4 portrait by default. A landscape document wraps its page in
 * <ContentW.Provider value={CW_LANDSCAPE}>. Every block below works out the width of its boxes from it, so a long value
 * wraps (or, in a figure column, shrinks) inside its own box instead of running over the next one.
 */
export const CW = 595.28 - 26 * MM
export const CW_LANDSCAPE = 841.89 - 26 * MM
export const ContentW = createContext(CW)
/** Width of the text inside one cell of a Grid of `cols` columns. */
export const cellW = (cols: number, cw = CW) => cw / cols - 20.05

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

const useLook = (w: W): Look => ({ w, font: w(400).fontFamily === 'Inter' ? 'inter' : 'helv', cw: useContext(ContentW) })

export function Letterhead({ c, logo, w }: { c: CompanyBlock; logo: string | null; w: W }) {
  const ids: [string, string][] = c.taxLine !== undefined ? (c.taxLine ? [['', c.taxLine]] : []) : ([['GSTIN', c.gstin], ['PAN', c.pan], ['CIN', c.cin]] as [string, string][]).filter(([, v]) => v)
  const l = useLook(w)
  // a landscape page is short: the closer spacing at the top leaves the room to the table
  return <PaperHead {...l} tight={l.cw === CW_LANDSCAPE} logo={logo} co={{ legalName: c.legalName, address: c.addressLine, contact: [c.tel, c.email, c.website].filter(Boolean).join('  ·  '), ids }} />
}

/** The title beside the logo, then the paper's own numbers in a box; with `party` that party's box stands beside them. */
export function TitleRow({ title, sub, refs, w, party, label }: { title: string; sub: string; refs: [string, string][]; w: W; party?: { label: string; node: ReactNode }; label?: string }) {
  const l = useLook(w)
  return <><PaperTitle {...l} title={title} sub={sub} /><PaperRefs {...l} refs={refs} party={party} label={label} /></>
}

export function Section({ title, children, w }: { title: string; children: ReactNode; w: W; /** kept for the callers; the spacing is the invoice's */ top?: number }) {
  return <PaperSection title={title} grid={Grid} w={w}>{children}</PaperSection>
}

export type Cell = PaperCell

/** Labelled values in the invoice's boxes, two to a row; a party gets a box of its own. */
export function Grid({ cols, cells, w, title }: { cols: number; cells: Cell[]; w: W; title?: string }) {
  return <PaperGrid {...useLook(w)} title={title} cols={cols} cells={cells} />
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
    longest(c.label, 7.4 * sc, true),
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
  const cw = useContext(ContentW)
  const font: FontKind = w(400).fontFamily === 'Inter' ? 'inter' : 'helv'
  const sc = grow ? tableScale(cols, rows, total, cw, font) : 1
  // set smaller, every column gets what it needs and shares what is left
  const small = sc < 1 ? columnNeeds(cols, rows, total, font, sc) : null, sum = small?.reduce((a, x) => a + x, 0) ?? 1
  const widths = small ? small.map((x) => (x * cw) / sum) : fitColumns(cols, rows, total, cw, font, grow)
  cols = cols.map((c, i) => ({ ...c, w: `${(widths[i] / cw) * 100}%` }))
  // a figure column (right-aligned) keeps its value on one line, shrinking it a little when it is long; any other cell wraps
  const cell = (c: Col, v: string, i: number, bold = false, head = false) => (
    <FitText key={i} pw={cw} one={c.right && !head} min={Math.min(6, 8.6 * sc)} style={{
      ...w(head || bold ? 700 : 400), width: c.w, textAlign: c.right ? 'right' : 'left', fontSize: (head ? 7.4 : 8.6) * sc, lineHeight: 1.21,
      color: head ? '#ffffff' : C.ink, paddingVertical: head ? 4.4 : 3.8, paddingHorizontal: px(6) * sc,
    }}>{v}</FitText>
  )
  // without a laid-out `lay` the headings are `fixed` inside the table, so they come again on each page the table runs on to
  const headRow = (fixed: boolean) => <View fixed={fixed} minPresenceAhead={40} style={{ flexDirection: 'row', backgroundColor: C.blue, alignItems: 'center' }}>{cols.map((c, i) => cell(c, c.label, i, true, true))}</View>
  const head = headRow(false), short = !lay && rows.length <= 4 // a small table stays in one piece
  return (
    <View wrap={!short}>
      {headRow(!lay && !short)}
      {rows.map((r, ri) => (
        <View key={ri} wrap={false}>
          {lay?.breaks.includes(ri) && head}
          <View style={{ flexDirection: 'row', borderBottomWidth: 0.7, borderBottomColor: P.row, borderBottomStyle: 'solid' }}>
            {lay?.sink && <Text style={{ position: 'absolute', fontSize: 1, color: '#ffffff' }} render={({ pageNumber }) => { lay.sink![ri] = pageNumber; return ' ' }} />}
            {cols.map((c, i) => cell(c, r[i] ?? '', i))}
          </View>
        </View>
      ))}
      {total && (
        <View wrap={false} style={{ flexDirection: 'row', backgroundColor: C.soft }}>{(() => {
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
  const l = useLook(w)
  return <PaperFoot {...l} left={left} right={right} pageH={l.cw === CW_LANDSCAPE ? 595.28 : 841.89} />
}

export const note = (w: W) => ({ ...w(400), fontSize: look().small, lineHeight: 1.28, color: C.muted })

/** A "label ... value" line under a table (opening balance, closing balance), set like the invoice's totals: at the right, with a thin line under it. */
export function KV({ k, v, w, kStyle, vStyle, top = 0 }: { k: string; v: string; w: W; kStyle?: Record<string, unknown>; vStyle?: Record<string, unknown>; top?: number }) {
  const width = 300, vw = 110
  return (
    <View wrap={false} style={{ width: '100%', maxWidth: width, alignSelf: 'flex-end', marginTop: top > 4 ? 3 : 0, minHeight: 16.5, paddingVertical: 2.6, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderBottomWidth: 0.7, borderBottomColor: P.row, borderBottomStyle: 'solid' }}>
      <FitText bw={width - vw - 8} fs={8.6} style={{ ...w(400), fontSize: 8.6, lineHeight: 1.21, flex: 1, paddingRight: 8, ...kStyle }}>{k}</FitText>
      <FitText bw={vw} fs={8.6} one min={6} style={{ ...w(700), fontSize: 8.6, lineHeight: 1.21, maxWidth: vw, textAlign: 'right', ...vStyle }}>{v}</FitText>
    </View>
  )
}
