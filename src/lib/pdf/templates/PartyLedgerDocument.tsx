import { Document, Page, Text } from '@react-pdf/renderer'
import type { Fonts } from './InvoiceDocument'
import { C, Footer, LH, Letterhead, PAGE_PAD, Section, Table, TitleRow, px, sz, weightOf, type CompanyBlock } from './docKit'

/** 17 Dec (Siddharth): a party's ledger for a period, in INR: opening balance, each document with debit, credit and running balance, closing balance. */
export interface PartyLedgerPayload {
  company: CompanyBlock; party: string; gstin: string; treatment: string; source: string; from: string; to: string; generatedOn: string
  opening: string; closing: string; closingMeaning: string; totalDebit: string; totalCredit: string; rows: string[][]
  /** 1620 customer portal statement: its own title, refs and the Dr/Cr line written for the customer. */
  title?: string; refs?: [string, string][]; drCrNote?: string; footerRight?: string
}

export function PartyLedgerDocument({ p, f, logo }: { p: PartyLedgerPayload; f: Fonts; logo: string | null }) {
  const w = weightOf(f)
  return (
    <Document title={`Ledger ${p.party} ${p.from} to ${p.to}`} author={p.company.legalName}>
      <Page size="A4" style={{ ...PAGE_PAD, ...w(400), fontSize: sz(8.4), color: C.ink, lineHeight: LH }}>
        <Letterhead c={p.company} logo={logo} w={w} />
        <TitleRow w={w} title={p.title ?? 'LEDGER ACCOUNT'} sub={p.party} refs={p.refs ?? [['Party', p.party], ['GSTIN', p.gstin || '-'], ['GST treatment', p.treatment || '-'], ['Period', `${p.from} to ${p.to}`], ['Source', p.source]]} />
        <Section title="Amounts in INR" w={w} top={8}>
          <Table w={w}
            cols={[{ label: 'Date', w: '11%' }, { label: 'Type', w: '13%' }, { label: 'Reference', w: '20%' }, { label: 'Details', w: '18%' }, { label: 'Debit', w: '12%', right: true }, { label: 'Credit', w: '12%', right: true }, { label: 'Balance', w: '14%', right: true }]}
            rows={[['', '', 'Opening balance', '', '', '', p.opening], ...p.rows]}
            total={['', '', 'Closing balance', '', p.totalDebit, p.totalCredit, p.closing]} />
        </Section>
        <Text style={{ marginTop: px(6), fontSize: sz(8) }}>{p.closingMeaning.replace(/₹\s?/g, 'Rs ')/* the rupee sign runs into the figures in the PDF font */} {p.drCrNote ?? 'Dr means the party owes us; Cr means we owe the party.'}</Text>
        <Footer w={w} left={`${p.company.legalName} · Ledger ${p.party} · ${p.from} to ${p.to} · ${p.generatedOn}`} right={p.footerRight ?? 'Computer-generated ledger'} />
      </Page>
    </Document>
  )
}
