import { Document, Page, View, Text, pdf } from '@react-pdf/renderer'
import type { Styles } from '@react-pdf/renderer'
import type { ReactNode } from 'react'
import type { Fonts } from './InvoiceDocument'
import { breakWider } from './fitText'
import { FxFoot, FxHead, FxNextPage, type FxPaper } from './FxPaperDocument'

/** The NOC to DRT as the letter Fedrex has always sent CONCOR (Sandesh's NOC file, Aug 2024 to July 2026): same words, same order. The heading, the container table and the foot are those of the invoice. A long container list runs over pages with its heading. */
export interface FxLetter {
  title: string; docNo: string; watermark: string | null
  company: FxPaper['company']; palette: FxPaper['palette']; logoSize: FxPaper['logoSize']
  date: string; to: string[]
  subject: { bl: string; boxes: string; how: string }
  customer: string | null; facts: [string, string][]
  body: string[]; validTo: string; time: string; ask: string
  cols: string[]; rows: string[][]
  prepared: string | null
}
const PAD_X = 36.8, W = 595.28 - PAD_X * 2

export function FxLetterDocument({ d, f }: { d: FxLetter; f: Fonts }) {
  const w = (b?: boolean): Styles[string] => (f.inter ? { fontFamily: 'Inter', fontWeight: b ? 700 : 400 } : { fontFamily: b ? f.bold : f.reg })
  const P = d.palette, co = d.company
  const T = ({ b, s, bw, children }: { b?: boolean; s?: Styles[string]; bw?: number; children?: ReactNode }) => <Text hyphenationCallback={bw ? breakWider(bw, 9.2, 0, !!b) : undefined} style={{ ...w(b), fontSize: 9.2, lineHeight: 1.4, color: P.ink, ...s }}>{children}</Text>
  const cw = (d.cols.length > 3 ? [1, 3, 2, 2] : [1, 3, 2]).map((x, _, a) => (x / a.reduce((m, n) => m + n, 0)) * W)
  // `fixed` may only be there on the heading: even fixed={false} makes the PDF library tear a row over two pages
  const row = (c: string[], i: number, head = false) => (
    <View key={i} wrap={false} {...(head ? { fixed: true } : {})} style={{ flexDirection: 'row', backgroundColor: head ? P.blue : undefined, borderBottomWidth: head ? 0 : 0.6, borderBottomColor: P.line }}>
      {c.map((x, k) => <View key={k} style={{ width: cw[k], paddingHorizontal: 5, paddingVertical: head ? 4.5 : 3.6 }}><T b={head || k === 1} bw={cw[k] - 10} s={{ fontSize: head ? 7.4 : 8.4, color: head ? '#FFFFFF' : P.ink }}>{x}</T></View>)}
    </View>)
  return (
    <Document title={`${d.title} ${d.docNo}`} author={d.company.legalName}>
      <Page size="A4" style={{ paddingTop: 21, paddingBottom: 34, paddingHorizontal: PAD_X }}>
        <FxNextPage co={co} title={d.title} no={d.docNo} P={P} f={f} logoSize={d.logoSize} />
        {d.watermark ? <View fixed style={{ position: 'absolute', top: 360, left: 0, width: 595, alignItems: 'center' }}><T b s={{ fontSize: 74, color: P.tint, transform: 'rotate(-28deg)' }}>{d.watermark}</T></View> : null}
        <FxHead co={co} title={d.title} sub="Release of containers" P={P} f={f} logoSize={d.logoSize} />
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}><T>{'NOC NO : '}<T b>{d.docNo}</T></T><T b>{`DATE : ${d.date}`}</T></View>
        <View style={{ marginTop: 16 }}><T>To,</T>{d.to.map((x, i) => <T key={i} bw={W}>{x}</T>)}</View>
        <View style={{ marginTop: 18 }}><T bw={W}>SUBJECT: Release of BL NO. <T b>{d.subject.bl || '-'}</T> containing <T b>{`"${d.subject.boxes}" ${d.subject.how}.`}</T></T></View>
        <View style={{ marginTop: 14 }}>{d.customer ? <T b>{d.customer}</T> : null}{d.facts.filter(([, v]) => v).map(([k, v]) => <View key={k} style={{ flexDirection: 'row' }}><T s={{ width: 78 }}>{`${k} :`}</T><T b bw={W - 80} s={{ width: W - 80 }}>{v}</T></View>)}</View>
        <View style={{ marginTop: 16 }}><T>Dear Sir / Madam,</T><T bw={W}>{d.body[0]}</T><T s={{ marginLeft: 20, marginVertical: 3 }}>{'NOC Validity till Date: '}<T b>{`${d.validTo || '-'}  ${d.validTo ? d.time : ''}`}</T></T><T bw={W}>{d.body[1]}</T></View>
        <View style={{ marginTop: 12 }}>{row(d.cols, -1, true)}{d.rows.map((r, i) => row(r, i))}</View>
        <View wrap={false} style={{ marginTop: 16 }}><T>{`${d.ask} `}<T b>{d.validTo || '-'}</T></T><T>Thanking you</T><T s={{ marginTop: 14 }}>Yours Faithfully</T><T b>{`For ${co.legalName}`}</T>
          <View style={{ height: 44 }} /><T s={{ fontSize: 8.5 }}>{`Authorised signatory${d.prepared ? ` (prepared by ${d.prepared})` : ''}`}</T></View>
        <FxFoot left={d.docNo} right={`For ${co.legalName}`} P={P} f={f} />
      </Page>
    </Document>
  )
}
export const fxLetterBlob = (d: FxLetter, f: Fonts): Promise<Blob> => pdf(<FxLetterDocument d={d} f={f} />).toBlob()
