import { Document, Page, Text } from '@react-pdf/renderer'
import type { Fonts } from './InvoiceDocument'
import { C, Footer, LH, Letterhead, PAGE_PAD, Section, Table, TitleRow, px, sz, weightOf, type CompanyBlock } from './docKit'

/** K17: the Kinetic NVOCC agent settlement for one month (Admin only: built only from the Admin-only statement page). */
export interface KlSettlementPayload {
  company: CompanyBlock; agent: string; ref: string; month: string; currency: string; status: string; generatedOn: string
  rows: string[][]; kineticDue: string; agentDue: string; net: string; netText: string
}

export function KlSettlementDocument({ p, f, logo }: { p: KlSettlementPayload; f: Fonts; logo: string | null }) {
  const w = weightOf(f)
  return (
    <Document title={`${p.ref} ${p.agent}`} author={p.company.legalName}>
      <Page size="A4" style={{ ...PAGE_PAD, ...w(400), fontSize: sz(8.6), color: C.ink, lineHeight: LH }}>
        <Letterhead c={p.company} logo={logo} w={w} />
        <TitleRow w={w} title="AGENT SETTLEMENT" sub={p.agent} refs={[['Statement', p.ref], ['Month', p.month], ['Currency', p.currency], ['Status', p.status], ['Generated', p.generatedOn]]} />
        <Section title="Lines" w={w} top={8}>
          <Table w={w}
            cols={[{ label: 'Booking', w: '17%' }, { label: 'Side', w: '8%' }, { label: 'What', w: '36%' }, { label: 'Agent collected', w: '13%', right: true }, { label: 'Kinetic due', w: '13%', right: true }, { label: 'Agent due', w: '13%', right: true }]}
            rows={p.rows} total={['', '', 'Totals', '', p.kineticDue, p.agentDue]} />
        </Section>
        <Text style={{ marginTop: px(8), ...w(600) }}>{p.netText}: {p.currency} {p.net}</Text>
        <Footer w={w} left={`${p.company.legalName} · ${p.ref} · ${p.generatedOn}`} right="Computer-generated statement" />
      </Page>
    </Document>
  )
}
