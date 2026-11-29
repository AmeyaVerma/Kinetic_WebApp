import { Image, Text, View } from '@react-pdf/renderer'
import type { ReactNode } from 'react'
import type { Fonts } from './InvoiceDocument'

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
}

export type W = (weight: 400 | 600 | 700) => { fontFamily: string; fontWeight?: 400 | 700 }
export const weightOf = (f: Fonts): W => (w) => (f.inter ? { fontFamily: 'Inter', fontWeight: w === 600 ? 700 : w } : { fontFamily: w === 400 ? f.reg : f.bold })

export function Letterhead({ c, logo, w }: { c: CompanyBlock; logo: string | null; w: W }) {
  const [t1, t2] = (c.tagline || 'Your Cargo. Our Commitment.').split(/(?<=\.)\s+/)
  return (
    <View fixed style={{ flexDirection: 'row', alignItems: 'center', paddingBottom: px(7), borderBottomWidth: px(2.2), borderBottomColor: C.blue, borderBottomStyle: 'solid' }}>
      <View style={{ alignItems: 'center', marginRight: px(14) }}>
        {logo ? <Image src={logo} style={{ height: px(40), width: px(40) * (535 / 184) }} /> : <Text style={{ ...w(700), fontSize: sz(16), color: C.blue }}>RKS</Text>}
        <Text style={{ ...w(700), fontSize: sz(6.6), marginTop: 2 }}>
          <Text style={{ color: C.orange }}>{t1} </Text>
          <Text style={{ color: C.blue }}>{t2 ?? ''}</Text>
        </Text>
      </View>
      <View style={{ flex: 1, alignItems: 'flex-end' }}>
        <Text style={{ ...w(700), fontSize: sz(11), color: C.navy }}>{c.legalName}</Text>
        <Text style={{ ...w(400), fontSize: sz(7.6), color: C.muted, textAlign: 'right' }}>{c.addressLine}</Text>
        <Text style={{ ...w(400), fontSize: sz(7.6), color: C.muted, textAlign: 'right' }}>{[c.tel, c.email, c.website].filter(Boolean).join(' · ')}</Text>
        <Text style={{ ...w(400), fontSize: sz(7.6), color: C.muted, textAlign: 'right' }}>{[`GSTIN ${c.gstin}`, `PAN ${c.pan}`, `CIN ${c.cin}`].join(' · ')}</Text>
      </View>
    </View>
  )
}

export function TitleRow({ title, sub, refs, w }: { title: string; sub: string; refs: [string, string][]; w: W }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: px(10), marginBottom: px(8) }}>
      <View style={{ justifyContent: 'center', flex: 1, paddingRight: px(12) }}>
        <Text style={{ ...w(700), fontSize: sz(17), color: C.blue, letterSpacing: 0.6, lineHeight: LH }}>{title}</Text>
        <Text style={{ ...w(400), fontSize: sz(7.6), color: C.muted, marginTop: 0, lineHeight: LH }}>{sub}</Text>
      </View>
      <View style={{ width: px(250), borderWidth: 0.75, borderColor: C.line, borderStyle: 'solid', borderRadius: 3, overflow: 'hidden' }}>
        {refs.map(([k, v], i) => (
          <View key={k} style={{ flexDirection: 'row', borderBottomWidth: i === refs.length - 1 ? 0 : 0.75, borderBottomColor: C.line, borderBottomStyle: 'solid' }}>
            <Text style={{ ...w(400), width: refs.some(([x]) => x.length > 14) ? '41%' : '36.5%', backgroundColor: C.soft, color: C.muted, fontSize: sz(7.2), textTransform: 'uppercase', letterSpacing: 0.3, paddingVertical: px(3), paddingHorizontal: px(8) }}>{k}</Text>
            <Text style={{ ...w(700), flex: 1, textAlign: 'right', fontSize: sz(8.6), paddingVertical: px(3), paddingHorizontal: px(8) }}>{v}</Text>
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
                    <Text style={{ ...w(400), fontSize: sz(6.8), color: C.muted, textTransform: 'uppercase', letterSpacing: 0.3 }}>{cell.k}</Text>
                    {cell.node ?? <Text style={{ ...w(cell.big ? 700 : cell.party ? 700 : 600), fontSize: cell.big ? 11 : 8.6, color: cell.big ? C.navy : C.ink }}>{cell.v}</Text>}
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

export function Table({ cols, rows, total, w, lay }: { cols: Col[]; rows: string[][]; total?: string[]; w: W; lay?: TableLayout }) {
  const cell = (c: Col, v: string, i: number, bold = false, head = false) => (
    <Text key={i} style={{
      ...w(head || bold ? 700 : 400), width: c.w, textAlign: c.right ? 'right' : 'left', fontSize: head ? 7.2 : 8.6,
      textTransform: head ? 'uppercase' : undefined, letterSpacing: head ? 0.3 : 0,
      color: head ? '#ffffff' : C.ink, paddingVertical: head ? px(4) : px(3), paddingHorizontal: px(6),
    }}>{v}</Text>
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
  return (
    <View fixed style={{ position: 'absolute', left: 13 * MM, right: 13 * MM, top: 841.89 - 8 * MM - 17, borderTopWidth: 0.75, borderTopColor: C.line, borderTopStyle: 'solid', paddingTop: px(3), flexDirection: 'row', justifyContent: 'space-between' }}>
      <Text style={{ ...w(400), fontSize: sz(6.8), color: C.muted, maxWidth: '70%' }}>{left}</Text>
      <Text style={{ ...w(400), fontSize: sz(6.8), color: C.muted }} render={({ pageNumber, totalPages }) => `${right} · Page ${pageNumber} of ${totalPages}`} />
    </View>
  )
}

export const note = (w: W) => ({ ...w(400), fontSize: sz(7.4), color: C.muted })
