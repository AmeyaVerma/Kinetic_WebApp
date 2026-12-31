import { Document, Page, Text } from '@react-pdf/renderer'
import type { Fonts } from './InvoiceDocument'
import { C, CW_LANDSCAPE, ContentW, Footer, KV, LH, Letterhead, PAGE_PAD, Section, Table, TitleRow, px, sz, weightOf, type CompanyBlock } from './docKit'
import { FitText } from '../components/FitText'

/** R3: an agent's Statement of Account built from bookings, in USD: Import and Export sections with subtotals, then the balance. Admin only (the data comes from statement_get). */
export interface StatementPdfPayload {
  company: CompanyBlock
  agent: string
  period: string
  number: string
  status: string
  draft?: boolean
  imports: string[][]
  exports: string[][]
  importSub: string
  exportSub: string
  charges: string
  opening: string
  payments: string[][]
  adjustments: string[][]
  closing: string
  reconciled: string
  finalisedBy: string
  generatedOn: string
}

const COLS = [{ label: 'Booking', w: '13%' }, { label: 'Customer', w: '15%' }, { label: 'Shipper', w: '15%' }, { label: 'POL - POD', w: '18%' }, { label: 'Containers', w: '9%' }, { label: 'Sell', w: '8.5%', right: true }, { label: 'Buy', w: '8.5%', right: true }, { label: 'Rebate from agent', w: '6.5%', right: true }, { label: 'Profit', w: '7.5%', right: true }]

/** the PDF font has no arrow: it came out as an apostrophe between the ports */
const ports = (r: string[]) => r.map((v) => v.replace(/\s*→\s*/g, ' - '))

export function StatementDocument({ p, f, logo }: { p: StatementPdfPayload; f: Fonts; logo: string | null }) {
  const w = weightOf(f)
  const line = (a: string, b: string, bold = false, key?: string) => (
    <KV key={key ?? a} k={a} v={b} w={w} kStyle={{ ...w(bold ? 700 : 400), fontSize: sz(8.2) }} vStyle={{ ...w(bold ? 700 : 400), fontSize: sz(8.2) }} />
  )
  return (
    <Document title={`Statement of Account ${p.number || p.agent}`} author={p.company.legalName}>
      <Page size="A4" orientation="landscape" style={{ ...PAGE_PAD, ...w(400), fontSize: sz(8.2), color: C.ink, lineHeight: LH }}>
       <ContentW.Provider value={CW_LANDSCAPE}>
        {p.draft && <Text fixed style={{ position: 'absolute', top: 200, left: 160, fontSize: 110, color: '#E5E7EB', transform: 'rotate(-25deg)', ...w(700) }}>DRAFT</Text>}
        <Letterhead c={p.company} logo={logo} w={w} />
        <TitleRow w={w} title="STATEMENT OF ACCOUNT" sub={`${p.agent} · ${p.period}`} refs={[['Statement', p.number || 'Draft'], ['Agent', p.agent], ['Period', p.period], ['Status', p.status]]} />
        <Section title="Imports (USD)" w={w} top={6}>
          <Table w={w} cols={COLS} rows={p.imports.length ? p.imports.map(ports) : [['—', '', '', '', 'No import bookings', '', '', '', '']]} total={['Import subtotal', '', '', '', '', '', '', '', p.importSub]} />
        </Section>
        <Section title="Exports (USD)" w={w} top={8}>
          <Table w={w} cols={COLS} rows={p.exports.length ? p.exports.map(ports) : [['—', '', '', '', 'No export bookings', '', '', '', '']]} total={['Export subtotal', '', '', '', '', '', '', '', p.exportSub]} />
        </Section>
        <Section title="Balance (USD)" w={w} top={8}>
          {line('Opening balance', p.opening)}
          {line('Charges in the period (imports + exports)', p.charges)}
          {p.payments.map((r, i) => line(r[0], r[1], false, `p${i}`))}
          {p.adjustments.map((r, i) => line(r[0], r[1], false, `a${i}`))}
          <KV top={5} k="CLOSING BALANCE (USD)" v={p.closing} w={w} kStyle={{ ...w(700), color: C.blue, fontSize: sz(10) }} vStyle={{ color: C.blue, fontSize: sz(10) }} />
          <FitText bw={CW_LANDSCAPE} style={{ ...w(400), fontSize: sz(7), color: C.muted, marginTop: px(3) }}>{p.reconciled}</FitText>
        </Section>
        <Footer w={w} left={`${p.company.legalName} · Statement of Account · ${p.finalisedBy ? `Finalised by ${p.finalisedBy}` : 'Draft: not final'} · ${p.generatedOn}`} right="Computer-generated statement" />
       </ContentW.Provider>
      </Page>
    </Document>
  )
}
