import { Document, Page, Text } from '@react-pdf/renderer'
import type { Fonts } from './InvoiceDocument'
import { C, Footer, LH, Letterhead, PAGE_PAD, Section, Table, TitleRow, px, sz, weightOf, type CompanyBlock } from './docKit'

/** E1.6: a customer statement for a period, laid out like the SOA: opening balance, each invoice, credit note and payment, closing balance, one table per currency. */
export interface CustomerStatementPayload {
  company: CompanyBlock; customer: string; from: string; to: string; generatedOn: string
  tables: { currency: string; opening: string; closing: string; ageing: string[][]; rows: string[][] }[]
}

export function CustomerStatementDocument({ p, f, logo }: { p: CustomerStatementPayload; f: Fonts; logo: string | null }) {
  const w = weightOf(f)
  return (
    <Document title={`Statement ${p.customer} ${p.from} to ${p.to}`} author={p.company.legalName}>
      <Page size="A4" style={{ ...PAGE_PAD, ...w(400), fontSize: sz(8.6), color: C.ink, lineHeight: LH }}>
        <Letterhead c={p.company} logo={logo} w={w} />
        <TitleRow w={w} title="STATEMENT OF ACCOUNT" sub={p.customer} refs={[['Customer', p.customer], ['Period', `${p.from} to ${p.to}`], ['Generated', p.generatedOn]]} />
        {p.tables.length === 0 && <Text style={{ marginTop: px(8) }}>Nothing was billed or received in this period.</Text>}
        {p.tables.map((t) => (
          <Section key={t.currency} title={`Amounts in ${t.currency}`} w={w} top={8}>
            <Table w={w}
              cols={[{ label: 'Date', w: '14%' }, { label: 'Document', w: '30%' }, { label: 'Billed', w: '18%', right: true }, { label: 'Received / credited', w: '19%', right: true }, { label: 'Balance', w: '19%', right: true }]}
              rows={[['', 'Opening balance', '', '', t.opening], ...t.rows]} total={['', 'Closing balance', '', '', t.closing]} />
          </Section>
        ))}
        {p.tables.map((t) => (
          <Section key={`age-${t.currency}`} title={`Ageing of the balance, ${t.currency}`} w={w} top={8}>
            <Table w={w} cols={[{ label: 'Age of billing', w: '60%' }, { label: 'Amount', w: '40%', right: true }]} rows={t.ageing} />
          </Section>
        ))}
        <Footer w={w} left={`${p.company.legalName} · Statement ${p.from} to ${p.to} · ${p.generatedOn}`} right="Computer-generated statement" />
      </Page>
    </Document>
  )
}
