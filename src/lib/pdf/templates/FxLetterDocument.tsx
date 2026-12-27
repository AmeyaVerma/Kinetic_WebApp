import { Document, Page, View, Text, Image, pdf } from '@react-pdf/renderer'
import type { Styles } from '@react-pdf/renderer'
import type { ReactNode } from 'react'
import type { Fonts } from './InvoiceDocument'
import { breakWider } from './fitText'

/** The NOC to DRT as the letter Fedrex has always sent CONCOR (Sandesh's NOC file, Aug 2024 to July 2026): same words, same order. A long container list runs over pages with its heading. */
export interface FxLetter {
  title: string; docNo: string; watermark: string | null
  company: { legalName: string; lines: string[]; logoUrl: string | null }
  date: string; to: string[]
  subject: { bl: string; boxes: string; how: string }
  customer: string | null; facts: [string, string][]
  body: string[]; validTo: string; time: string; ask: string
  cols: string[]; rows: string[][]
  prepared: string | null
}
const W = 595.28 - 100, INK = '#1A1A1A', LINE = '#555555'

export function FxLetterDocument({ d, f }: { d: FxLetter; f: Fonts }) {
  const w = (b?: boolean): Styles[string] => (f.inter ? { fontFamily: 'Inter', fontWeight: b ? 700 : 400 } : { fontFamily: b ? f.bold : f.reg })
  const T = ({ b, s, bw, children }: { b?: boolean; s?: Styles[string]; bw?: number; children?: ReactNode }) => <Text hyphenationCallback={bw ? breakWider(bw, 10, 0, !!b) : undefined} style={{ ...w(b), fontSize: 10, lineHeight: 1.4, color: INK, ...s }}>{children}</Text>
  const cw = d.cols.length > 3 ? [55, 135, 80, 80] : [55, 135, 80]
  const row = (c: string[], i: number, head = false) => (
    <View key={i} wrap={false} fixed={head} style={{ flexDirection: 'row' }}>
      {c.map((x, k) => <View key={k} style={{ width: cw[k], borderWidth: 0.7, borderColor: LINE, marginLeft: k ? -0.7 : 0, marginTop: head ? 0 : -0.7, paddingVertical: 3, paddingHorizontal: 5 }}><T b bw={cw[k] - 10} s={{ textAlign: 'center', fontSize: 9.5 }}>{x}</T></View>)}
    </View>)
  return (
    <Document title={`${d.title} ${d.docNo}`} author={d.company.legalName}>
      <Page size="A4" style={{ paddingTop: 34, paddingBottom: 40, paddingHorizontal: 50 }}>
        {d.watermark ? <View fixed style={{ position: 'absolute', top: 360, left: 0, width: 595, alignItems: 'center' }}><T b s={{ fontSize: 74, color: '#F3DAD5', transform: 'rotate(-28deg)' }}>{d.watermark}</T></View> : null}
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <View style={{ width: 170 }}>{d.company.logoUrl ? <Image src={d.company.logoUrl} style={{ width: 160, height: 36, objectFit: 'contain', objectPosition: 'left top' }} /> : null}<T b s={{ marginTop: 4 }}>{d.company.legalName}</T></View>
          <View style={{ width: 300 }}>{d.company.lines.map((x, i) => <T key={i} bw={300} s={{ fontSize: 8, textAlign: 'right' }}>{x}</T>)}</View>
        </View>
        <View style={{ height: 0.8, backgroundColor: LINE, marginTop: 8, marginBottom: 10 }} />
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><T>{'NOC NO : '}<T b>{d.docNo}</T></T><T b>{`DATE : ${d.date}`}</T></View>
        <View style={{ marginTop: 16 }}><T>To,</T>{d.to.map((x, i) => <T key={i} bw={W}>{x}</T>)}</View>
        <View style={{ marginTop: 18 }}><T bw={W}>SUBJECT: Release of BL NO. <T b>{d.subject.bl || '-'}</T> containing <T b>{`"${d.subject.boxes}" ${d.subject.how}.`}</T></T></View>
        <View style={{ marginTop: 14 }}>{d.customer ? <T b>{d.customer}</T> : null}{d.facts.map(([k, v]) => <View key={k} style={{ flexDirection: 'row' }}><T s={{ width: 78 }}>{`${k} :`}</T><T b bw={W - 80} s={{ width: W - 80 }}>{v || '-'}</T></View>)}</View>
        <View style={{ marginTop: 16 }}><T>Dear Sir / Madam,</T><T bw={W}>{d.body[0]}</T><T s={{ marginLeft: 20, marginVertical: 3 }}>{'NOC Validity till Date: '}<T b>{`${d.validTo || '-'}  ${d.validTo ? d.time : ''}`}</T></T><T bw={W}>{d.body[1]}</T></View>
        <View style={{ marginTop: 12 }}>{row(d.cols, -1, true)}{d.rows.map((r, i) => row(r, i))}</View>
        <View wrap={false} style={{ marginTop: 16 }}><T>{`${d.ask} `}<T b>{d.validTo || '-'}</T></T><T>Thanking you</T><T s={{ marginTop: 14 }}>Yours Faithfully</T><T b>{`For ${d.company.legalName}`}</T>
          <View style={{ height: 44 }} /><T s={{ fontSize: 8.5 }}>{`Authorised signatory${d.prepared ? ` (prepared by ${d.prepared})` : ''}`}</T></View>
        <Text fixed style={{ ...w(), position: 'absolute', bottom: 18, left: 50, right: 50, fontSize: 7, color: '#777777', textAlign: 'right' }} render={({ pageNumber, totalPages }) => (totalPages > 1 ? `${d.docNo}   page ${pageNumber} of ${totalPages}` : '')} />
      </Page>
    </Document>
  )
}
export const fxLetterBlob = (d: FxLetter, f: Fonts): Promise<Blob> => pdf(<FxLetterDocument d={d} f={f} />).toBlob()
