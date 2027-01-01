import { Image, Text, View } from '@react-pdf/renderer'
import { Children, Fragment, cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { FitText } from '../components/FitText'
import { fitSize, measure, type FontKind } from './fitText'
import { C as INV } from './InvoiceDocument'

/**
 * The invoice's look for every other paper (siddharth, 30 and 31 Dec 2026: "make all documents clean like the invoice"): logo left and title right,
 * the company under them, a blue rule, rounded boxes with "label  value" lines, a blue table head with thin row lines, and the same footer.
 * docKit (RKS papers, statements, agent SOA) and klKit (Kinetic NVOCC papers) both draw with these blocks, so the papers cannot drift apart.
 * Nothing stands at a fixed height: a long value wraps inside its box and pushes the rest down.
 */
export const P = INV
export type Wt = (weight: 400 | 700) => { fontFamily: string; fontWeight?: 400 | 700 | 800 }
/** `tight` is the closer spacing a paper may use when that saves a page. */
export interface Look { w: Wt; font: FontKind; cw: number; tight?: boolean }
export const TOP = 34.5
const LINE = 1.21
export const look = (tight = false) => ({ text: tight ? 7.7 : 8.6, head: tight ? 6.7 : 7.4, small: tight ? 6.8 : 7.6, gap: tight ? 5 : 8.3, row: tight ? 1 : 1.6, padV: tight ? 3.6 : 5.4, padH: 7.2 })
/** Text width inside one of two boxes that stand side by side. */
export const HALF_GAP = 8.3
export const halfInner = (cw: number) => (cw - HALF_GAP) / 2 - 2 * 7.2 - 1.5

export interface HeadCompany { legalName: string; address: string; contact: string; ids: [string, string][] }

/** Logo, then the company's name, address, contact and numbers, and the blue rule. The title goes beside the logo (PaperTitle). */
export function PaperHead({ co, logo, w, cw, tight }: Look & { co: HeadCompany; logo: string | null | undefined }) {
  const line = { ...w(400), fontSize: tight ? 7.4 : 8.2, lineHeight: LINE, color: P.body, marginBottom: 1.1 }
  return (
    <View>
      <View style={{ minHeight: tight ? 48 : 65.5 }}>
        {logo ? <Image src={logo} style={{ width: 153, height: tight ? 44 : 60, marginLeft: 1.9, objectFit: 'contain', objectPosition: 'left top' }} /> : null}
      </View>
      <FitText bw={cw} style={{ ...w(700), fontSize: 9.6, lineHeight: LINE, color: P.ink, marginBottom: 1.4 }}>{co.legalName}</FitText>
      {co.address.split(/\n+/).filter((x) => x.trim()).map((x, i) => <FitText key={i} bw={cw} style={line}>{x.trim()}</FitText>)}
      {co.contact ? <FitText bw={cw} style={line}>{co.contact}</FitText> : null}
      {co.ids.length ? (
        <Text style={{ ...line, marginBottom: 0 }}>
          {co.ids.map(([k, v], i) => <Fragment key={k}>{i ? '  ·  ' : ''}{k ? `${k} ` : ''}{k === 'GSTIN' ? <Text style={{ ...w(700), fontSize: 9.6, color: P.ink }}>{v}</Text> : v}</Fragment>)}
        </Text>
      ) : null}
      <View style={{ height: 1.5, marginTop: tight ? 4 : 7, backgroundColor: P.blue }} />
    </View>
  )
}

/** The paper's title at the top right, beside the logo, with one line under it. It is placed on the page, so it needs no room in the flow. */
export function PaperTitle({ title, sub, w, font, tight }: Look & { title: string; sub: string }) {
  const width = 340
  return (
    <View style={{ position: 'absolute', top: TOP, right: 37, width, alignItems: 'flex-end' }}>
      <Text hyphenationCallback={(x) => [x]} style={{ ...w(700), fontSize: fitSize(title, width - 2, tight ? 17 : 19, 0.8, true, 12, font), lineHeight: LINE, color: P.blue, letterSpacing: 0.8, textAlign: 'right' }}>{title}</Text>
      {sub ? <FitText bw={width} style={{ ...w(400), fontSize: tight ? 7.7 : 8.6, lineHeight: LINE, color: P.body, textAlign: 'right', marginTop: 2 }}>{sub}</FitText> : null}
    </View>
  )
}

export const BoxLabel = ({ children, w, tight }: { children: ReactNode; w: Wt; tight?: boolean }) => (
  <Text minPresenceAhead={60} style={{ ...w(700), fontSize: look(tight).head, lineHeight: LINE, color: P.label, letterSpacing: 0.8, marginBottom: tight ? 2 : 3 }}>{children}</Text>
)
export const boxStyle = (tight?: boolean) => { const s = look(tight); return { borderWidth: 0.75, borderColor: P.border, borderStyle: 'solid' as const, borderRadius: 5, paddingTop: s.padV, paddingBottom: s.padV - 0.4, paddingHorizontal: s.padH } }

/** One labelled value. `node` or `party` is a name with its address and gets a box of its own; `hl` is printed bold, `big` bold and blue. */
export interface PaperCell { k: string; v?: string; node?: ReactNode; hl?: boolean; big?: boolean; party?: boolean; span?: number }

/** "label  value" lines, two to a row as on the invoice (four on a landscape page); a cell as wide as the grid takes the whole row. */
function Rows({ cells, cols, width, ...L }: Look & { cells: PaperCell[]; cols: number; width: number }) {
  const s = look(L.tight), gap = 14, per = cols === 1 ? 1 : L.cw > 700 ? 4 : 2, part = (width - gap * (per - 1)) / per
  const rows: { full: boolean; cells: PaperCell[] }[] = []
  for (const c of cells) {
    const last = rows[rows.length - 1], full = per > 1 && (c.span ?? 1) >= cols
    if (!full && last && !last.full && last.cells.length < per) last.cells.push(c)
    else rows.push({ full, cells: [c] })
  }
  // the labels under each other share one width, so the values line up
  const kw = Array.from({ length: per }, (_, i) => Math.min(part * 0.46, Math.max(50, ...rows.map((r) => (r.cells[i] ? measure(r.cells[i].k, s.text, 0, false, L.font) + 8 : 0)))))
  const one = (c: PaperCell, i: number, wide: number) => (
    <View key={i} style={{ width: wide, marginLeft: i ? gap : 0, flexDirection: 'row', marginBottom: s.row }}>
      {c.k.trim() ? <FitText bw={kw[i] - 4} style={{ ...L.w(400), width: kw[i], paddingRight: 4, fontSize: s.text, lineHeight: LINE, color: P.label }}>{c.k}</FitText> : null}
      <FitText bw={wide - (c.k.trim() ? kw[i] : 0)} style={{ ...L.w(c.big || c.hl ? 700 : 400), flex: 1, fontSize: c.big ? s.text + 0.8 : s.text, lineHeight: LINE, color: c.big ? P.blue : P.ink }}>{c.v?.trim() ? c.v : '-'}</FitText>
    </View>
  )
  return <>{rows.map((r, n) => <View key={n} wrap={false} style={{ flexDirection: 'row' }}>{r.cells.map((c, i) => one(c, i, r.full ? width : part))}</View>)}</>
}

const isParty = (c: PaperCell) => !!c.node || !!c.party

/** The boxes of a section: a box for each party (two beside each other), then one box with every other value. */
export function PaperGrid({ title, cells, cols, children, ...L }: Look & { title?: string; cells: PaperCell[]; cols: number; children?: ReactNode }) {
  const s = look(L.tight), parties = cells.filter(isParty), rest = cells.filter((c) => !isParty(c))
  const pairs: PaperCell[][] = []
  for (let i = 0; i < parties.length; i += 2) pairs.push(parties.slice(i, i + 2))
  const inner = L.cw - 2 * s.padH - 1.5
  return (
    <View>
      {pairs.map((p, i) => (
        <View key={i} wrap={false} style={{ flexDirection: 'row', marginTop: i ? s.gap : 0 }}>
          {p.map((c, n) => (
            <View key={n} style={{ ...boxStyle(L.tight), width: p.length === 1 ? L.cw : (L.cw - HALF_GAP) / 2, marginLeft: n ? HALF_GAP : 0 }}>
              <BoxLabel w={L.w} tight={L.tight}>{c.k.toUpperCase()}</BoxLabel>
              {c.node ?? <FitText bw={p.length === 1 ? inner : halfInner(L.cw)} style={{ ...L.w(700), fontSize: s.text, lineHeight: LINE, color: P.ink }}>{c.v?.trim() ? c.v : '-'}</FitText>}
            </View>
          ))}
        </View>
      ))}
      {rest.length || children ? (
        <View style={{ ...boxStyle(L.tight), marginTop: pairs.length ? s.gap : 0 }}>
          {title ? <BoxLabel w={L.w} tight={L.tight}>{title.toUpperCase()}</BoxLabel> : null}
          <Rows {...L} cells={rest} cols={cols} width={inner} />
          {children}
        </View>
      ) : null}
    </View>
  )
}

/** The paper's own numbers and dates; with `party` they stand beside that party's box, as "Bill to" and "Invoice details" do. */
export function PaperRefs({ refs, party, label = 'DETAILS', ...L }: Look & { refs: [string, string][]; party?: { label: string; node: ReactNode }; label?: string }) {
  const s = look(L.tight), half = (L.cw - HALF_GAP) / 2, cells = refs.map(([k, v], i) => ({ k, v, hl: i === 0 }))
  if (!party) return <View style={{ marginTop: s.gap }}><PaperGrid {...L} title={label} cells={cells} cols={2} /></View>
  return (
    <View wrap={false} style={{ flexDirection: 'row', marginTop: s.gap }}>
      <View style={{ ...boxStyle(L.tight), width: half }}><BoxLabel w={L.w} tight={L.tight}>{party.label.toUpperCase()}</BoxLabel>{party.node}</View>
      <View style={{ ...boxStyle(L.tight), width: half, marginLeft: HALF_GAP }}><BoxLabel w={L.w} tight={L.tight}>{label}</BoxLabel><Rows {...L} cells={cells} cols={1} width={halfInner(L.cw)} /></View>
    </View>
  )
}

/** A section: a grid carries the heading inside its box; anything else (a table, terms) has the heading above it. */
export function PaperSection({ title, children, grid, w, tight }: { title: string; children: ReactNode; grid: unknown; w: Wt; tight?: boolean }) {
  const s = look(tight), kids = Children.toArray(children)
  const first = kids[0], own = isValidElement(first) && first.type === grid
  // a heading with one small table stays with it, never alone at the foot of a page
  const rows = kids.length === 1 && isValidElement(first) ? (first.props as { rows?: unknown[] }).rows : undefined
  return (
    <View wrap={!(rows && rows.length <= 4)} style={{ marginTop: s.gap }}>
      {own ? cloneElement(first as ReactElement<{ title?: string }>, { title }) : <BoxLabel w={w} tight={tight}>{title.toUpperCase()}</BoxLabel>}
      {own ? kids.slice(1) : children}
    </View>
  )
}

/** The foot of every page: a line, a note on the left, the paper's number and (when there is more than one page) the page on the right. */
export function PaperFoot({ left, right, w, font, cw, pageH }: Look & { left: string; right: string; pageH: number }) {
  const fs = 7, need = measure(`${right}  ·  Page 99 of 99`, fs, 0, false, font) + 2, rw = Math.min(cw * 0.45, need)
  const st = { ...w(400), fontSize: fs, lineHeight: LINE, color: P.label }
  return (
    <View fixed style={{ position: 'absolute', left: 36.85, top: pageH - 47, width: cw }}>
      <View style={{ height: 0.7, backgroundColor: P.border, marginBottom: 4.5 }} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <FitText bw={cw - rw - 10} style={{ ...st, width: cw - rw - 10 }}>{left}</FitText>
        {need <= rw
          ? <Text style={{ ...st, width: rw, textAlign: 'right' }} render={({ pageNumber, totalPages }) => (totalPages > 1 ? `${right}  ·  Page ${pageNumber} of ${totalPages}` : right)} />
          : <View style={{ width: rw, alignItems: 'flex-end' }}><FitText bw={rw} style={{ ...st, textAlign: 'right' }}>{right}</FitText><Text style={{ ...st, textAlign: 'right' }} render={({ pageNumber, totalPages }) => (totalPages > 1 ? `Page ${pageNumber} of ${totalPages}` : ' ')} /></View>}
      </View>
    </View>
  )
}
