import { Document, Page, View, Text, Image, pdf } from '@react-pdf/renderer'
import type { Styles } from '@react-pdf/renderer'
import type { ReactNode } from 'react'
import type { Fonts } from './InvoiceDocument'
import { breakWider } from './fitText'

/**
 * Fedrex papers without money on them (26 Dec 2026): the NOC for gate pass and the job order for the CFS. Same look as the RKS formats Fedrex uses for its
 * invoices (RksDocument): logo and company header, two boxes, a box of label and value pairs, a table, a few lines of text and places to sign. A long container
 * list runs over pages; the table heading and the document number repeat on each.
 */
export interface FxPaper {
  title: string; sub: string; watermark: string | null
  company: { legalName: string; addressLines: string[]; gstin: string | null; pan: string | null; logoUrl: string | null }
  docNo: string
  left: { label: string; name: string; lines: string[] }
  right: { label: string; rows: [string, string][]; /** the value that stands out; without it the document number */ strong?: string }
  /** pairs in two columns; null: the paper has none */ box: { title: string; rows: [string, string, string, string][] } | null
  table: { title: string; cols: { label: string; /** share of the width */ w: number; right?: boolean }[]; rows: string[][]; total?: string[] | null }
  text: string[]
  sign: string[]
  terms: string[]
  palette: typeof C
  logoSize: [number, number]
}
const C = { blue: '#C4372F', ink: '#2A1F1D', muted: '#6E625F', line: '#F0E4DF', box: '#EAD5CC', tint: '#FDEFE9', words: '#FFF6E0', chip: '#FDE7C0', terms: '#3E3431', faint: '#A1938F' }
const PAD_X = 36.8, CW = 595.28 - PAD_X * 2, LH = 1.32

type Look = { P: typeof C; f: Fonts }
const face = (f: Fonts, weight: 400 | 700 | 800) => (f.inter ? { fontFamily: 'Inter', fontWeight: weight } : { fontFamily: weight === 400 ? f.reg : f.bold })
/** The heading every Fedrex paper starts with: the invoice's logo, title, company block and red line. */
export function FxHead({ co, title, sub, P, f, logoSize }: Look & { co: FxPaper['company']; title: string; sub: string; logoSize: [number, number] }) {
  const w = (x: 400 | 700 | 800) => face(f, x)
  return (
    <View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <View style={{ width: logoSize[0] + 20, height: 46 }}>{co.logoUrl ? <Image src={co.logoUrl} style={{ width: logoSize[0], height: logoSize[1], marginLeft: 4, marginTop: (46 - logoSize[1]) / 2, objectFit: 'contain', objectPosition: 'left top' }} /> : null}</View>
          <View style={{ alignItems: 'flex-end', paddingTop: 3, width: 320 }}>
            <Text hyphenationCallback={breakWider(320, 19.5, 0, true)} style={{ ...w(800), fontSize: 19.5, color: P.blue, letterSpacing: 0.4, textAlign: 'right' }}>{title}</Text>
            <Text style={{ ...w(400), fontSize: 7.6, color: P.muted, marginTop: 4 }}>{sub}</Text>
          </View>
        </View>
        <Text style={{ ...w(700), fontSize: 9.2, lineHeight: LH, marginTop: 5 }}>{co.legalName}</Text>
        {co.addressLines.map((s, i) => <Text key={i} hyphenationCallback={breakWider(CW, 7.55, 0, false)} style={{ ...w(400), fontSize: 7.55, lineHeight: LH, color: P.muted, marginTop: i ? 0 : 2 }}>{s}</Text>)}
        {co.gstin || co.pan ? <Text style={{ ...w(400), fontSize: 7.8, color: P.muted, marginTop: 2.5 }}>{co.gstin ? <>GSTIN <Text style={{ ...w(700), color: P.ink }}>{co.gstin}</Text></> : null}{co.gstin && co.pan ? '   ·   ' : ''}{co.pan ? <>PAN <Text style={{ ...w(700), color: P.ink }}>{co.pan}</Text></> : null}</Text> : null}
        <View style={{ height: 1.2, backgroundColor: P.blue, marginTop: 7, marginBottom: 8 }} />
    </View>
  )
}
export function FxFoot({ left, right, P, f }: Look & { left: string; right: string }) {
  const w = (x: 400 | 700 | 800) => face(f, x)
  return (
        <View fixed style={{ position: 'absolute', bottom: 13, left: PAD_X, right: PAD_X, flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 0.6, borderTopColor: P.line, paddingTop: 5 }}>
          <Text style={{ ...w(400), fontSize: 6.8, color: P.faint }}>{left}</Text>
          <Text style={{ ...w(400), fontSize: 6.8, color: P.faint }} render={({ pageNumber, totalPages }) => (totalPages > 1 ? `Page ${pageNumber} of ${totalPages}` : right)} />
        </View>
  )
}
/** From page 2 on: a small logo, the company, the title and the number, as the long invoices have. Page 1 has the full heading instead. */
export function FxNextPage({ co, title, no, P, f, logoSize }: { co: FxPaper['company']; title: string; no: string; P: typeof C; f: Fonts; logoSize: [number, number] }) {
  const w = (b: boolean) => (f.inter ? { fontFamily: 'Inter', fontWeight: b ? 700 : 400 } : { fontFamily: b ? f.bold : f.reg })
  return (
    <View fixed render={({ pageNumber }) => (pageNumber < 2 ? null : (
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', borderBottomWidth: 1.2, borderBottomColor: P.blue, paddingBottom: 6, marginBottom: 9 }}>
        <View>{co.logoUrl ? <Image src={co.logoUrl} style={{ width: logoSize[0] * 0.6, height: logoSize[1] * 0.6, objectFit: 'contain', objectPosition: 'left top' }} /> : null}<Text style={{ ...w(true), fontSize: 7.4, color: P.ink, marginTop: 4 }}>{co.legalName}</Text></View>
        <View style={{ alignItems: 'flex-end' }}><Text style={{ ...w(true), fontSize: 12, color: P.blue }}>{title}</Text>{no ? <Text style={{ ...w(true), fontSize: 7.6, color: P.ink, marginTop: 3 }}>{no}</Text> : null}</View>
      </View>))} />
  )
}

export function FxPaperDocument({ d, f }: { d: FxPaper; f: Fonts }) {
  const P = d.palette
  type St = Styles[string]
  const w = (weight: 400 | 700 | 800) => (f.inter ? { fontFamily: 'Inter', fontWeight: weight } : { fontFamily: weight === 400 ? f.reg : f.bold })
  const T = ({ style, bw, children }: { style: St; bw?: number; children?: ReactNode }) => (
    <Text hyphenationCallback={bw ? breakWider(bw, Number(style.fontSize ?? 8.4), 0, Number(style.fontWeight ?? 400) >= 700) : undefined} style={style}>{children}</Text>
  )
  const box = { borderWidth: 0.7, borderColor: P.box, borderRadius: 4, paddingVertical: 6, paddingHorizontal: 8 }
  const txt = { ...w(400), fontSize: 8.4, lineHeight: LH }
  const lbl = (t: string) => <T style={{ ...w(700), fontSize: 6.6, letterSpacing: 1.3, color: P.muted, marginBottom: 2.5 }}>{t.toUpperCase()}</T>
  const pw = (CW - 9) / 2
  // a column nobody filled is left out; the others share its room
  const keep = d.table.cols.map((_, k) => k).filter((k) => !d.table.rows.length || d.table.rows.some((r) => r[k]))
  const cols = keep.map((k) => d.table.cols[k]); const pick = (r: string[]) => keep.map((k) => r[k] ?? '')
  const sum = cols.reduce((a, c) => a + c.w, 0)
  const cw = cols.map((c) => (c.w / sum) * CW)
  // `fixed` may only be there on the heading: even fixed={false} makes the PDF library tear a row over two pages
  const row = (cells: string[], i: number, o: { bold?: boolean; head?: boolean } = {}) => (
    <View key={i} wrap={false} {...(o.head ? { fixed: true } : {})} style={{ flexDirection: 'row', backgroundColor: o.head ? P.blue : o.bold ? P.tint : undefined, borderBottomWidth: o.head ? 0 : 0.6, borderBottomColor: P.line }}>
      {pick(cells).map((c, k) => <View key={k} style={{ width: cw[k], paddingHorizontal: 3.5, paddingVertical: o.head ? 4.5 : 3.6 }}><T bw={cw[k] - 7} style={{ ...w(o.bold || o.head ? 700 : 400), fontSize: o.head ? 7 : 7.8, lineHeight: LH, color: o.head ? '#FFFFFF' : P.ink, textAlign: cols[k]?.right ? 'right' : 'left' }}>{c}</T></View>)}
    </View>
  )
  const co = d.company
  return (
    <Document title={`${d.title} ${d.docNo}`} author={co.legalName}>
      <Page size="A4" style={{ paddingTop: 21, paddingBottom: 34, paddingHorizontal: PAD_X, color: P.ink }}>
        <FxNextPage co={co} title={d.title} no={d.docNo} P={P} f={f} logoSize={d.logoSize} />
        {d.watermark ? <View fixed style={{ position: 'absolute', top: 360, left: 0, width: 595, alignItems: 'center' }}><T style={{ ...w(800), fontSize: 74, color: P.tint, transform: 'rotate(-28deg)' }}>{d.watermark}</T></View> : null}
        <FxHead co={co} title={d.title} sub={d.sub} P={P} f={f} logoSize={d.logoSize} />

        <View style={{ flexDirection: 'row' }}>
          <View style={{ ...box, width: pw }}>
            {lbl(d.left.label)}<T bw={pw - 16} style={{ ...txt, ...w(700) }}>{d.left.name || '-'}</T>
            {d.left.lines.filter(Boolean).map((s, i) => <T key={i} bw={pw - 16} style={txt}>{s}</T>)}
          </View>
          <View style={{ ...box, width: pw, marginLeft: 9 }}>
            {lbl(d.right.label)}
            {d.right.rows.filter(([, v]) => v).map(([k, v]) => <View key={k} style={{ flexDirection: 'row', marginBottom: 0.6 }}><T style={{ ...txt, width: 78, color: P.muted }}>{k}</T><T bw={pw - 94} style={{ ...txt, flex: 1, ...(v === (d.right.strong ?? d.docNo) ? w(700) : {}) }}>{v}</T></View>)}
          </View>
        </View>
        {d.box?.rows.length ? <View style={{ ...box, marginTop: 7 }}>
          {lbl(d.box.title)}
          {d.box.rows.map(([a, b, c, e]) => { const vw = (CW - 16 - 78 * 2 - 8) / 2; return (
            <View key={a} style={{ flexDirection: 'row', marginBottom: 0.6 }}>
              <T style={{ ...txt, width: 78, color: P.muted }}>{a}</T><T bw={vw} style={{ ...txt, width: vw }}>{b}</T>
              <T style={{ ...txt, width: 78, marginLeft: 8, color: P.muted }}>{c}</T><T bw={vw} style={{ ...txt, width: vw }}>{e}</T>
            </View>) })}
        </View> : null}

        <View style={{ marginTop: 9 }}>
          {lbl(d.table.title)}
          {row(d.table.cols.map((c) => c.label), -1, { head: true })}
          {d.table.rows.map((r, i) => row(r, i))}
          {d.table.total ? row(d.table.total, 1e6, { bold: true }) : null}
        </View>

        {d.text.length ? <View wrap={false} style={{ backgroundColor: P.words, borderLeftWidth: 2, borderLeftColor: P.blue, borderRadius: 3, paddingVertical: 6, paddingHorizontal: 9, marginTop: 9 }}>{d.text.map((t, i) => <T key={i} bw={CW - 20} style={{ ...txt, marginTop: i ? 3 : 0 }}>{t}</T>)}</View> : null}
        <View wrap={false}>
          {d.sign.length ? <View style={{ flexDirection: 'row', marginTop: 44 }}>{d.sign.map((s, i) => <View key={s} style={{ width: (CW - 14 * 3) / 4 + (d.sign.length < 3 ? 60 : 0), marginLeft: i ? (d.sign.length === 2 ? 'auto' : 14) : d.sign.length === 1 ? 'auto' : 0 }}><View style={{ height: 0.7, backgroundColor: P.faint }} /><T bw={(CW - 42) / 4} style={{ ...w(400), fontSize: 7.6, lineHeight: LH, color: P.muted, marginTop: 3 }}>{s}</T></View>)}</View> : null}
          {d.terms.length ? <View style={{ marginTop: 14 }}><T style={{ ...w(700), fontSize: 7, color: P.terms, marginBottom: 2 }}>Terms and conditions</T>{d.terms.map((t, i) => <T key={i} bw={CW} style={{ ...w(400), fontSize: 6.6, lineHeight: 1.4, color: P.terms }}>{`${i + 1}. ${t}`}</T>)}</View> : null}
        </View>
        <FxFoot left={`${d.title} ${d.docNo}`} right={`For ${co.legalName}`} P={P} f={f} />
      </Page>
    </Document>
  )
}

export const fxPaperBlob = (d: FxPaper, f: Fonts): Promise<Blob> => pdf(<FxPaperDocument d={d} f={f} />).toBlob()
