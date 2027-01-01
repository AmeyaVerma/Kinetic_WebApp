import { Text, View } from '@react-pdf/renderer'
import { createContext, useContext, type ReactNode } from 'react'
import { forCompany, type Fonts } from '../templates/InvoiceDocument'
import { FitText } from '../components/FitText'
import { TNUM, type FontKind } from '../templates/fitText'
import { P, PaperFoot, PaperGrid, PaperHead, PaperRefs, PaperSection, PaperTitle, look, type Look, type PaperCell } from '../templates/paperLook'

/**
 * Building blocks of the Kinetic NVOCC papers (CRO, Onboard confirmation, CAN, Delivery Order, Off-loading letter, booking confirmation, TDR), drawn
 * in the invoice's look (paperLook.tsx). Company identity always comes from Company settings; nothing here names a company.
 *
 * Every block takes the density `dn`: 0 is the normal spacing, 1 the tighter one that `klOpDocBlob` uses only when it
 * saves a page.
 */

export const K = {
  blue: P.blue, navy: P.ink, accent: '#e8665c', line: P.border, soft: P.words, muted: P.label, ink: P.ink, hl: '#fff7e0',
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
export const S = (dn: Dn) => ({ body: dn ? 7.4 : 8.2, value: look(!!dn).text, small: look(!!dn).small, gap: look(!!dn).gap })

export const PAGE_STYLE = (f: Fonts, dn: Dn) => ({
  paddingTop: 34.5, paddingBottom: 56, paddingLeft: SIDE, paddingRight: SIDE,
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

const useLook = (): Look => { const { w, font, dn } = useKl(); return { w, font, cw: CW, tight: !!dn } }

export function KlLetterhead({ co }: { co: KlCompany }) {
  const ids = ([['GSTIN', co.gstin], ['PAN', co.pan], ['CIN', co.cin]] as [string, string | null | undefined][]).filter((x): x is [string, string] => !!x[1])
  return <PaperHead {...useLook()} logo={co.logoSrc} co={{ legalName: co.legalName, address: co.address, contact: [co.tel, co.email, co.website].filter(Boolean).join('  ·  '), ids }} />
}

/** The title beside the logo, then the paper's own numbers in a box; with `party` that party's box stands beside them. */
export function KlTitle({ title, sub, refs, party, label }: { title: string; sub: string; refs: [string, string][]; party?: { label: string; node: ReactNode }; label?: string }) {
  const l = useLook()
  return <><PaperTitle {...l} title={title} sub={sub} /><PaperRefs {...l} refs={refs} party={party} label={label} /></>
}

export function KlSection({ title, children }: { title: string; children: ReactNode }) {
  const { w, tight } = useLook()
  return <PaperSection title={title} grid={KlGrid} w={w} tight={tight}>{children}</PaperSection>
}

export type Cell = PaperCell

/** Text width inside the box of a party, when `cols` boxes stand beside each other. */
export const cellInner = (cols: number, span = 1) => (CW / cols) * span - 20.05

/** Labelled values in the invoice's boxes, two to a row; a party gets a box of its own. */
export function KlGrid({ cols, cells, title }: { cols: number; cells: Cell[]; title?: string }) {
  return <PaperGrid {...useLook()} title={title} cols={cols} cells={cells} />
}

/** A party cell: name in bold, then its address and ids. */
export function PartyLines({ name, lines, bw }: { name: string; lines: (string | null | undefined)[]; bw: number }) {
  const { w, s } = useKl()
  return (
    <View>
      <FitText bw={bw} style={{ ...w(700), fontSize: s.value, lineHeight: 1.21 }}>{name || '-'}</FitText>
      {lines.filter((x): x is string => !!x && !!x.trim()).map((l, i) => <FitText key={i} bw={bw} style={{ ...w(400), fontSize: s.value, lineHeight: 1.21, marginTop: 1.6 }}>{l}</FitText>)}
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
 * A table with the invoice's blue head. `cols[].w` are shares that add up to 1; figure columns (right) keep their value on one
 * line, shrinking a long one a little. The head repeats on every page the table runs onto; an optional total row ends it.
 */
export function KlTable({ id, cols, rows, total }: { id: string; cols: Col[]; rows: string[][]; total?: string[] }) {
  const { w, s, dn, f } = useKl()
  const lay = useContext(LayCtx)
  const tw = CW
  const ws = cols.map((c) => c.w * tw)
  const padH = 4
  const cell = (c: Col, i: number, v: string, kind: 'head' | 'row' | 'total') => (
    <FitText key={i} bw={ws[i] - padH * 2} one={!!c.right && kind !== 'head'} min={5.5} style={{
      ...w(kind === 'row' ? 400 : 700), width: ws[i], textAlign: c.right ? 'right' : c.center ? 'center' : 'left',
      fontSize: kind === 'head' ? look(!!dn).head : s.value, lineHeight: 1.21,
      ...(c.right && kind !== 'head' && f.inter ? TNUM : {}),
      color: kind === 'head' ? '#ffffff' : K.ink, paddingVertical: kind === 'head' ? (dn ? 2.8 : 4.4) : dn ? 2 : 3.8, paddingHorizontal: padH,
    }}>{v}</FitText>
  )
  const head = <View style={{ flexDirection: 'row', backgroundColor: K.blue, alignItems: 'center' }}>{cols.map((c, i) => cell(c, i, c.label, 'head'))}</View>
  const breaks = lay?.breaks[id] ?? []
  if (lay?.sink) lay.sink[id] = []
  return (
    <View>
      {head}
      {rows.map((r, ri) => (
        <View key={ri} wrap={false}>
          {breaks.includes(ri) && head}
          <View style={{ flexDirection: 'row', borderBottomWidth: 0.7, borderBottomColor: P.row, borderBottomStyle: 'solid' }}>
            {lay?.sink && <Text style={{ position: 'absolute', fontSize: 1, color: '#ffffff' }} render={({ pageNumber }) => { lay.sink![id][ri] = pageNumber; return ' ' }} />}
            {cols.map((c, i) => cell(c, i, r[i] ?? '', 'row'))}
          </View>
        </View>
      ))}
      {total && (
        <View wrap={false} style={{ flexDirection: 'row', backgroundColor: P.sumFill }}>
          {(() => {
            // a label with empty cells after it spans them ("Total: 40 containers")
            let span = 1
            while (span < cols.length - 1 && !(total[span] ?? '')) span++
            const lw = ws.slice(0, span).reduce((a, b) => a + b, 0)
            return [
              <FitText key="l" bw={lw - padH * 2} style={{ ...w(700), width: lw, fontSize: s.value, lineHeight: 1.21, paddingVertical: dn ? 2 : 3.8, paddingHorizontal: padH }}>{total[0] ?? ''}</FitText>,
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
  const fs = size ?? s.small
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

/** A short note in the invoice's tinted box (an instruction the reader must not miss). */
export function KlNote({ children, bold = false }: { children: ReactNode; bold?: boolean }) {
  const { w, s, dn } = useKl()
  return (
    <View wrap={false} style={{ marginTop: s.gap, paddingVertical: dn ? 3.5 : 5.5, paddingHorizontal: 7, backgroundColor: K.soft, borderRadius: 5 }}>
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
        <FitText bw={CW * 0.48} style={{ ...w(700), fontSize: s.value, textAlign: 'right' }}>{forCompany(legalName)}</FitText>
        {signed ? <View style={{ height: dn ? 20 : 28 }} /> : null}
        <Text style={{ ...w(400), fontSize: s.small, color: K.muted, textAlign: 'right', width: CW * 0.48 }}>{right ?? (signed ? 'Authorised signatory' : 'Computer-generated document. No signature required.')}</Text>
      </View>
    </View>
  )
}

/** The footer on every page: a note on the left, the document number and "Page X of Y" on the right. */
export function KlFooter({ left, docNo }: { left: string; docNo: string }) {
  return <PaperFoot {...useLook()} left={left} right={docNo} pageH={PAGE_H} />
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
