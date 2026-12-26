import { Document, Page, Text, View } from '@react-pdf/renderer'
import type { Fonts } from './InvoiceDocument'
import { C, Footer, LH, Letterhead, PAGE_PAD, TitleRow, px, sz, weightOf, type CompanyBlock } from './docKit'

/** Local charges for a customer: one page, ports, container types, charges, validity, GST extra. Nothing internal: not which rate is his own. */
export interface LocalChargesPayload {
  company: CompanyBlock; customer: string; date: string; valid: string
  parts: { title: string; types: string[]; rows: { name: string; per: string; currency: string; cells: string[]; one: string | null; gst: string }[] }[]
}

export function LocalChargesDocument({ p, f, logo, scale = 1 }: { p: LocalChargesPayload; f: Fonts; logo: string | null; scale?: number }) {
  const w = weightOf(f)
  const fs = (n: number) => sz(n) * scale
  const pad = { paddingVertical: px(4.5) * scale, paddingHorizontal: px(6) }
  return (
    <Document title={`Local charges ${p.customer} ${p.date}`} author={p.company.legalName}>
      <Page size="A4" style={{ ...PAGE_PAD, ...w(400), fontSize: sz(8.4), color: C.ink, lineHeight: LH }}>
        <Letterhead c={p.company} logo={logo} w={w} />
        <TitleRow w={w} title="LOCAL CHARGES" sub="Charges at our end, before GST" refs={[['Customer', p.customer], ['Date', p.date], ['Validity', p.valid]]} />
        {p.parts.map((s) => {
          const n = Math.max(s.types.length, 1); const tw = Math.min(13, 42 / n); const nameW = 100 - 10 - 9 - 7 - tw * n
          const cell = (v: string, width: number, right = false, head = false, key?: string | number, bold = false) => (
            <Text key={key} style={{ ...w(head || bold ? 700 : 400), width: `${width}%`, textAlign: right ? 'right' : 'left', fontSize: fs(head ? 7.6 : 9.2), color: head ? '#ffffff' : C.ink, ...pad }}>{v}</Text>)
          return (
            <View key={s.title} style={{ marginTop: px(12) * scale }}>
              <Text style={{ ...w(700), fontSize: fs(10.5), color: C.navy, marginBottom: px(4) }}>{s.title}</Text>
              <View style={{ borderWidth: 0.75, borderColor: C.line, borderStyle: 'solid' }}>
                <View style={{ flexDirection: 'row', backgroundColor: C.navy }}>
                  {cell('Charge', nameW, false, true, 'c')}{cell('Per', 10, false, true, 'p')}{(s.types.length ? s.types : ['Rate']).map((t) => cell(t, tw, true, true, t))}{cell('Currency', 9, true, true, 'u')}{cell('GST', 7, true, true, 'g')}
                </View>
                {s.rows.map((r, i) => (
                  <View key={i} wrap={false} style={{ flexDirection: 'row', borderTopWidth: 0.75, borderTopColor: C.line, borderTopStyle: 'solid', backgroundColor: i % 2 ? C.soft : undefined }}>
                    {cell(r.name, nameW, false, false, 'n', true)}{cell(r.per, 10, false, false, 'p')}
                    {r.one != null ? cell(r.one, tw * n, true, false, 'o') : r.cells.map((v, k) => cell(v || '-', tw, true, false, k))}
                    {cell(r.currency, 9, true, false, 'u')}{cell(r.gst, 7, true, false, 'g')}
                  </View>
                ))}
              </View>
            </View>
          )
        })}
        <Text style={{ ...w(700), marginTop: px(12), fontSize: sz(9) }}>GST extra at the rate shown.</Text>
        <Text style={{ marginTop: px(3), fontSize: sz(8.4), color: C.muted }}>{`${p.valid}. Freight, detention, storage and charges not listed here are separate. Rates may change with notice.`}</Text>
        <Footer w={w} left={`${p.company.legalName} · Local charges · ${p.date}`} right="Computer-generated" />
      </Page>
    </Document>
  )
}
