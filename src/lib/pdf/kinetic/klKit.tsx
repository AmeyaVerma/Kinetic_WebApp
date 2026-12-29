import { Image, Text, View } from '@react-pdf/renderer'
import { createContext, useContext, type ReactNode } from 'react'
import type { Fonts } from '../templates/InvoiceDocument'
import { FitText } from '../components/FitText'
import { measure, TNUM, type FontKind } from '../templates/fitText'

/**
 * Building blocks for the Kinetic Line documents (CRO, Onboard confirmation, CAN, Delivery Order, Off-loading letter),
 * in the visual language of the RKS formats (docKit: letterhead with the logo on the left and the company on the right,
 * a title with a reference box, sections with a coloured bar, bordered grids of labelled cells, a navy table head that
 * repeats on every page, and a footer with "Page X of Y"). Company identity always comes from Company settings; nothing
 * here names a company.
 *
 * Every block takes the density `dn`: 0 is the normal spacing, 1 the tighter one that `klOpDocBlob` uses only when it
 * saves a page.
 */

export const K = {
  blue: '#1847a8', navy: '#12305f', accent: '#e8665c', line: '#c9d3e3', soft: '#eef3fb', muted: '#5d6b82', ink: '#1c2430', hl: '#fff7e0',
}
export const MM = 72 / 25.4
export const PAGE_W = 595.28
export const PAGE_H = 841.89
export const SIDE = 13 * MM
export const CW = PAGE_W - 2 * SIDE
export const LH = 1.3
/** Fonts used when the caller loaded none: the built-in Helvetica, so a document still prints. */
export const HELV: Fonts = { reg: 'Helvetica', bold: 'Helvetica-Bold', extra: 'Helvetica-Bold', inter: false }

export type Dn = 0 | 1
export type W = (weight: 400 | 700 | 800) => { fontFamily: string; fontWeight?: 400 | 700 | 800 }
export const weights = (f: Fonts): W => (wt) => (f.inter ? { fontFamily: 'Inter', fontWeight: wt } : { fontFamily: wt === 400 ? f.reg : f.bold })
export const fontKind = (f: Fonts): FontKind => (f.inter ? 'inter' : 'helv')

/** Sizes per density. */
export const S = (dn: Dn) => ({
  body: dn ? 7.5 : 8.1,
  label: dn ? 5.9 : 6.3,
  value: dn ? 7.6 : 8.2,
  small: dn ? 6.3 : 6.8,
  sec: dn ? 7 : 7.5,
  cellPad: dn ? 2 : 3,
  gap: dn ? 4.5 : 7.5,
})

export const PAGE_STYLE = (f: Fonts, dn: Dn) => ({
  paddingTop: 9 * MM, paddingBottom: 8 * MM + 18, paddingLeft: SIDE, paddingRight: SIDE,
  ...weights(f)(400), fontSize: S(dn).body, color: K.ink, lineHeight: LH,
})

/** What the letterhead prints, all from Company settings. */
export interface KlCompany {
  legalName: string
  address: string
  tel: string
  email: string
  website: string
  gstin?: string | null
  pan?: string | null
  cin?: string | null
  logoSrc?: string | null
}

/** Carries fonts and density down the tree, so every block reads the same ones. */
export const Ctx = createContext<{ f: Fonts; dn: Dn }>({ f: HELV, dn: 0 })
export const useKl = () => {
  const c = useContext(Ctx)
  return { ...c, w: weights(c.f), s: S(c.dn), font: fontKind(c.f) }
}

/** Logo artwork width for a given height: Kinetic Line's mark is 6.78 : 1. */
const LOGO_RATIO = 6.78

/**
 * An address in one line when it fits, otherwise in two lines broken at the comma nearest the middle (so a long address
 * never leaves one word alone on its second line). Line breaks already in the address are kept.
 */
export function balancedLines(text: string, bw: number, size: number, font: FontKind): string[] {
  const t = (text ?? '').trim()
  if (!t) return []
  if (t.includes('\n')) return t.split(/\n+/).map((x) => x.trim()).filter(Boolean)
  if (measure(t, size, 0, false, font) <= bw) return [t]
  const cuts = [...t.matchAll(/,\s*/g)].map((m) => ({ at: m.index ?? 0, len: m[0].length }))
  if (!cuts.length) return [t]
  const mid = t.length / 2
  const best = cuts.reduce((a, c) => (Math.abs(c.at - mid) < Math.abs(a.at - mid) ? c : a))
  return [t.slice(0, best.at + 1).trim(), t.slice(best.at + best.len).trim()]
}

/** The letterhead, repeated at the top of every page. */
export function KlLetterhead({ co }: { co: KlCompany }) {
  const { w, dn, font } = useKl()
  const lh = dn ? 20 : 23
  const lw = lh * LOGO_RATIO
  const bw = CW - lw - 14
  const ids = [co.gstin && `GSTIN ${co.gstin}`, co.pan && `PAN ${co.pan}`, co.cin && `CIN ${co.cin}`].filter(Boolean).join(' · ')
  return (
    <View fixed style={{ flexDirection: 'row', alignItems: 'center', paddingBottom: dn ? 4 : 6, borderBottomWidth: 1.6, borderBottomColor: K.blue, borderBottomStyle: 'solid' }}>
      <View style={{ width: lw + 14 }}>
        {co.logoSrc ? <Image src={co.logoSrc} style={{ width: lw, height: lh, objectFit: 'contain' }} /> : <Text hyphenationCallback={(x) => [x]} style={{ ...w(800), fontSize: dn ? 12 : 13, color: K.navy, lineHeight: LH }}>{co.legalName}</Text>}
      </View>
      <View style={{ flex: 1, alignItems: 'flex-end' }}>
        <FitText bw={bw} style={{ ...w(700), fontSize: dn ? 9.2 : 9.8, color: K.navy, textAlign: 'right', lineHeight: LH }}>{co.legalName}</FitText>
        {balancedLines(co.address, bw, dn ? 6.4 : 6.9, font).map((l, i) => <FitText key={i} bw={bw} style={{ ...w(400), fontSize: dn ? 6.4 : 6.9, color: K.muted, textAlign: 'right' }}>{l}</FitText>)}
        <FitText bw={bw} style={{ ...w(400), fontSize: dn ? 6.4 : 6.9, color: K.muted, textAlign: 'right' }}>{[co.tel, co.email, co.website].filter(Boolean).join(' · ')}</FitText>
        {ids ? <FitText bw={bw} style={{ ...w(400), fontSize: dn ? 6.4 : 6.9, color: K.muted, textAlign: 'right' }}>{ids}</FitText> : null}
      </View>
    </View>
  )
}

/** Title and sub-line on the left, the reference box (number, date, booking) on the right. */
export function KlTitle({ title, sub, refs }: { title: string; sub: string; refs: [string, string][] }) {
  const { w, dn } = useKl()
  const rw = 190
  const tw = CW - rw - 10
  const kw = 70
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: dn ? 6 : 9, marginBottom: dn ? 4 : 7 }}>
      <View style={{ justifyContent: 'center', width: tw }}>
        <FitText bw={tw} style={{ ...w(800), fontSize: dn ? 14 : 15.5, color: K.blue, letterSpacing: 0.5, lineHeight: LH }}>{title}</FitText>
        {sub ? <FitText bw={tw} style={{ ...w(400), fontSize: dn ? 6.6 : 7.1, color: K.muted, marginTop: 1, lineHeight: LH }}>{sub}</FitText> : null}
      </View>
      <View style={{ width: rw, borderWidth: 0.75, borderColor: K.line, borderStyle: 'solid', borderRadius: 3 }}>
        {refs.map(([k, v], i) => (
          <View key={k} style={{ flexDirection: 'row', borderBottomWidth: i === refs.length - 1 ? 0 : 0.75, borderBottomColor: K.line, borderBottomStyle: 'solid' }}>
            <FitText bw={kw - 10} style={{ ...w(400), width: kw, backgroundColor: K.soft, color: K.muted, fontSize: dn ? 5.9 : 6.3, letterSpacing: 0.3, paddingVertical: dn ? 1.6 : 2.4, paddingHorizontal: 5 }}>{k.toUpperCase()}</FitText>
            <FitText one bw={rw - kw - 10} style={{ ...w(700), flex: 1, textAlign: 'right', fontSize: dn ? 7.4 : 7.9, paddingVertical: dn ? 1.6 : 2.4, paddingHorizontal: 5 }}>{v || '-'}</FitText>
          </View>
        ))}
      </View>
    </View>
  )
}

/** A section heading with the accent bar, and its content. */
export function KlSection({ title, children }: { title: string; children: ReactNode }) {
  const { w, s } = useKl()
  return (
    <View style={{ marginTop: s.gap }}>
      <Text minPresenceAhead={36} style={{ ...w(700), fontSize: s.sec, letterSpacing: 0.6, color: K.navy, borderLeftWidth: 2.2, borderLeftColor: K.accent, borderLeftStyle: 'solid', paddingLeft: 4.5, marginBottom: 2.5 }}>{title.toUpperCase()}</Text>
      {children}
    </View>
  )
}

export interface Cell { k: string; v?: string; node?: ReactNode; hl?: boolean; big?: boolean; span?: number }

/** Text width inside one cell of a grid of `cols` equal columns (a cell may span several). */
export const cellInner = (cols: number, span = 1, pad = 3) => (CW / cols) * span - pad * 2 - 1.5

/** A bordered grid of labelled cells; each row is kept together on one page. */
export function KlGrid({ cols, cells }: { cols: number; cells: Cell[] }) {
  const { w, s } = useKl()
  const rows: Cell[][] = []
  let row: Cell[] = []
  let used = 0
  for (const c of cells) {
    const sp = Math.min(cols, c.span ?? 1)
    if (used + sp > cols) { rows.push(row); row = []; used = 0 }
    row.push(c); used += sp
  }
  if (row.length) rows.push(row)
  const pad = s.cellPad + 2
  return (
    <View style={{ borderWidth: 0.75, borderColor: K.line, borderStyle: 'solid', borderRadius: 3 }}>
      {rows.map((r, ri) => {
        const filled = r.reduce((a, c) => a + Math.min(cols, c.span ?? 1), 0)
        return (
          <View key={ri} wrap={false} style={{ flexDirection: 'row', borderBottomWidth: ri === rows.length - 1 ? 0 : 0.75, borderBottomColor: K.line, borderBottomStyle: 'solid' }}>
            {r.map((c, ci) => {
              const sp = Math.min(cols, c.span ?? 1)
              const last = ci === r.length - 1 && filled === cols
              const bw = cellInner(cols, sp, pad)
              return (
                <View key={ci} style={{ width: `${(100 * sp) / cols}%`, paddingTop: s.cellPad, paddingBottom: s.cellPad + 0.8, paddingHorizontal: pad, borderRightWidth: last ? 0 : 0.75, borderRightColor: K.line, borderRightStyle: 'solid', backgroundColor: c.hl ? K.hl : undefined }}>
                  <FitText bw={bw} style={{ ...w(400), fontSize: s.label, color: K.muted, letterSpacing: 0.3 }}>{c.k.toUpperCase()}</FitText>
                  {c.node ?? <FitText bw={bw} style={{ ...w(700), fontSize: c.big ? s.value + 2 : s.value, color: c.big ? K.navy : K.ink, lineHeight: LH }}>{c.v || '-'}</FitText>}
                </View>
              )
            })}
          </View>
        )
      })}
    </View>
  )
}

/** A party cell: name in bold, then its address and ids. */
export function PartyLines({ name, lines, bw }: { name: string; lines: (string | null | undefined)[]; bw: number }) {
  const { w, s } = useKl()
  return (
    <View>
      <FitText bw={bw} style={{ ...w(700), fontSize: s.value }}>{name || '-'}</FitText>
      {lines.filter((x): x is string => !!x && !!x.trim()).map((l, i) => <FitText key={i} bw={bw} style={{ ...w(400), fontSize: s.value - 0.4 }}>{l}</FitText>)}
    </View>
  )
}

export interface Col { label: string; w: number; right?: boolean; center?: boolean }

/**
 * Repeating the column headings on a continuation page. react-pdf has no repeating table head, so the document is laid
 * out twice or more: the first pass records which page every row lands on (`sink`), the next pass puts the headings
 * before each row that starts a page (`breaks`), until the breaks stop changing (the RKS documents do the same).
 */
export interface TableLayout { breaks: Record<string, number[]>; sink?: Record<string, number[]> }
const startsOfPages = (sink: number[]) => sink.map((pg, i) => (i > 0 && pg > sink[i - 1] ? i : -1)).filter((i) => i >= 0)
export async function withHeadings<T>(render: (lay: TableLayout) => Promise<T>): Promise<T> {
  let breaks: Record<string, number[]> = {}
  let out = await render({ breaks, sink: {} })
  for (let k = 0; k < 4; k++) {
    const sink: Record<string, number[]> = {}
    out = await render({ breaks, sink })
    const next: Record<string, number[]> = {}
    for (const [id, s] of Object.entries(sink)) next[id] = startsOfPages(s)
    const same = Object.keys({ ...next, ...breaks }).every((id) => JSON.stringify(next[id] ?? []) === JSON.stringify(breaks[id] ?? []))
    if (same) return out
    breaks = next
  }
  return render({ breaks })
}
export const LayCtx = createContext<TableLayout | undefined>(undefined)

/**
 * A table with a navy head. `cols[].w` are shares that add up to 1; figure columns (right) keep their value on one
 * line, shrinking a long one a little. The head repeats on every page the table runs onto; an optional total row ends it.
 */
export function KlTable({ id, cols, rows, total }: { id: string; cols: Col[]; rows: string[][]; total?: string[] }) {
  const { w, s, dn, f } = useKl()
  const lay = useContext(LayCtx)
  const tw = CW - 1.5
  const ws = cols.map((c) => c.w * tw)
  const padH = 4
  const cell = (c: Col, i: number, v: string, kind: 'head' | 'row' | 'total') => (
    <FitText key={i} bw={ws[i] - padH * 2} one={!!c.right && kind !== 'head'} min={5.5} style={{
      ...w(kind === 'row' ? 400 : 700), width: ws[i], textAlign: c.right ? 'right' : c.center ? 'center' : 'left',
      fontSize: kind === 'head' ? s.label + 0.3 : s.value - 0.3, letterSpacing: kind === 'head' ? 0.3 : 0,
      ...(c.right && kind !== 'head' && f.inter ? TNUM : {}),
      color: kind === 'head' ? '#ffffff' : K.ink, paddingVertical: kind === 'head' ? (dn ? 2.4 : 3.2) : dn ? 1.6 : 2.5, paddingHorizontal: padH,
    }}>{kind === 'head' ? v.toUpperCase() : v}</FitText>
  )
  const head = <View style={{ flexDirection: 'row', backgroundColor: K.navy }}>{cols.map((c, i) => cell(c, i, c.label, 'head'))}</View>
  const breaks = lay?.breaks[id] ?? []
  if (lay?.sink) lay.sink[id] = []
  return (
    <View style={{ borderWidth: 0.75, borderColor: K.line, borderStyle: 'solid' }}>
      {head}
      {rows.map((r, ri) => (
        <View key={ri} wrap={false}>
          {breaks.includes(ri) && head}
          <View style={{ flexDirection: 'row', borderTopWidth: 0.75, borderTopColor: K.line, borderTopStyle: 'solid', backgroundColor: ri % 2 ? '#fafbfd' : undefined }}>
            {lay?.sink && <Text style={{ position: 'absolute', fontSize: 1, color: '#ffffff' }} render={({ pageNumber }) => { lay.sink![id][ri] = pageNumber; return ' ' }} />}
            {cols.map((c, i) => cell(c, i, r[i] ?? '', 'row'))}
          </View>
        </View>
      ))}
      {total && (
        <View wrap={false} style={{ flexDirection: 'row', backgroundColor: K.soft, borderTopWidth: 0.75, borderTopColor: K.line, borderTopStyle: 'solid' }}>
          {(() => {
            // a label with empty cells after it spans them ("Total: 40 containers")
            let span = 1
            while (span < cols.length - 1 && !(total[span] ?? '')) span++
            const lw = ws.slice(0, span).reduce((a, b) => a + b, 0)
            return [
              <FitText key="l" bw={lw - padH * 2} style={{ ...w(700), width: lw, fontSize: s.value - 0.3, paddingVertical: dn ? 1.8 : 2.8, paddingHorizontal: padH }}>{total[0] ?? ''}</FitText>,
              ...cols.slice(span).map((c, j) => cell(c, span + j, total[span + j] ?? '', 'total')),
            ]
          })()}
        </View>
      )}
    </View>
  )
}

/** Plain paragraphs (numbered when `numbered`). */
export function KlList({ items, numbered = false, size }: { items: string[]; numbered?: boolean; size?: number }) {
  const { w, s, dn } = useKl()
  const fs = size ?? s.body
  return (
    <View>
      {items.map((t, i) => (
        <View key={i} wrap={false} style={{ flexDirection: 'row', marginBottom: dn ? 0.6 : 1.2, paddingLeft: 2 }}>
          <Text style={{ ...w(400), fontSize: fs, width: numbered ? 12 : 8, color: K.muted }}>{numbered ? `${i + 1}.` : '•'}</Text>
          <FitText bw={CW - 2 - (numbered ? 12 : 8) - 1} style={{ ...w(400), fontSize: fs, width: CW - 2 - (numbered ? 12 : 8) }}>{t}</FitText>
        </View>
      ))}
    </View>
  )
}

/** A short note in a tinted box with a blue bar (an instruction the reader must not miss). */
export function KlNote({ children, bold = false }: { children: ReactNode; bold?: boolean }) {
  const { w, s, dn } = useKl()
  return (
    <View wrap={false} style={{ marginTop: s.gap, paddingVertical: dn ? 3.5 : 5.5, paddingHorizontal: 7, backgroundColor: K.soft, borderRadius: 3, borderLeftWidth: 2.2, borderLeftColor: K.blue, borderLeftStyle: 'solid' }}>
      <Text style={{ ...w(bold ? 700 : 400), fontSize: s.body }}>{children}</Text>
    </View>
  )
}

/** The sign-off: "For <company>", and a line saying whether it is signed. */
export function KlSignOff({ legalName, left, right, signed }: { legalName: string; left?: string; right?: string; signed: boolean }) {
  const { w, s, dn } = useKl()
  return (
    <View wrap={false} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: dn ? 8 : 14 }}>
      <View style={{ width: CW * 0.5 }}>
        {left ? <FitText bw={CW * 0.5} style={{ ...w(400), fontSize: s.small, color: K.muted }}>{left}</FitText> : null}
      </View>
      <View style={{ alignItems: 'flex-end', width: CW * 0.48 }}>
        <FitText bw={CW * 0.48} style={{ ...w(700), fontSize: s.value, textAlign: 'right' }}>{`For ${legalName}`}</FitText>
        {signed ? <View style={{ height: dn ? 20 : 28 }} /> : null}
        <Text style={{ ...w(400), fontSize: s.small, color: K.muted }}>{right ?? (signed ? 'Authorised signatory' : 'Computer-generated document. No signature required.')}</Text>
      </View>
    </View>
  )
}

/** The footer on every page: a note on the left, the document number and "Page X of Y" on the right. */
export function KlFooter({ left, docNo }: { left: string; docNo: string }) {
  const { w, font } = useKl()
  const fs = 6.3
  const need = measure(`${docNo} · Page 99 of 99`, fs, 0, false, font) + 2
  const rw = Math.min(CW * 0.45, need)
  return (
    <View fixed style={{ position: 'absolute', left: SIDE, right: SIDE, top: PAGE_H - 8 * MM - 14, borderTopWidth: 0.6, borderTopColor: K.line, borderTopStyle: 'solid', paddingTop: 2.5, flexDirection: 'row', justifyContent: 'space-between' }}>
      <FitText bw={CW - rw - 8} style={{ ...w(400), fontSize: fs, color: K.muted, maxWidth: CW - rw - 8 }}>{left}</FitText>
      <Text style={{ ...w(400), fontSize: fs, color: K.muted, textAlign: 'right' }} render={({ pageNumber, totalPages }) => `${docNo} · Page ${pageNumber} of ${totalPages}`} />
    </View>
  )
}

/** A faint diagonal word across every page (DRAFT, SAMPLE). */
export function KlWatermark({ word, f }: { word: string; f: Fonts }) {
  return (
    <View fixed style={{ position: 'absolute', left: 0, top: 330, width: PAGE_W, alignItems: 'center' }}>
      <Text style={{ ...weights(f)(800), fontSize: 92, color: K.blue, opacity: 0.05, transform: 'rotate(-32deg)', letterSpacing: 4 }}>{word}</Text>
    </View>
  )
}

/** dd/mm/yyyy, for the dd-mm-yyyy dates the snapshots hold (and ISO dates). Anything else is returned as it is. */
export function ddmmyyyy(v: string | null | undefined): string {
  const t = (v ?? '').trim()
  let m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(t)
  if (m) return `${m[1]}/${m[2]}/${m[3]}`
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t)
  if (m) return `${m[3]}/${m[2]}/${m[1]}`
  return t
}
