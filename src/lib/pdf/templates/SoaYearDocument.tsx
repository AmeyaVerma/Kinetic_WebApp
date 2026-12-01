import { Document, Page, Text, View } from '@react-pdf/renderer'
import type { Fonts } from './InvoiceDocument'
import { C, Footer, LH, Letterhead, PAGE_PAD, Section, Table, TitleRow, note, px, sz, weightOf, type CompanyBlock } from './docKit'

/** G13: the year-end statement of one agent for a financial year, built from Completed SOAs only, with a block for the agent to sign. */
export interface SoaYearPayload {
  company: CompanyBlock; agent: string; fy: string; version: number; generatedOn: string
  opening: string; closing: string
  months: string[][]            // Month, SOA total, Give-backs deducted, Receipt, Closing balance
  givebacks: string[][]         // Booking, Container, Type, Owed, Status
  notCompleted: string[]
}

export function SoaYearDocument({ p, f, logo }: { p: SoaYearPayload; f: Fonts; logo: string | null }) {
  const w = weightOf(f)
  return (
    <Document title={`Year-end statement ${p.agent} ${p.fy}`} author={p.company.legalName}>
      <Page size="A4" style={{ ...PAGE_PAD, ...w(400), fontSize: sz(8.6), color: C.ink, lineHeight: LH }}>
        <Letterhead c={p.company} logo={logo} w={w} />
        <TitleRow w={w} title="YEAR-END STATEMENT" sub={`${p.agent} · FY ${p.fy}`} refs={[['Agent', p.agent], ['Financial year', `${p.fy} (1 April to 31 March)`], ['Version', String(p.version)], ['Generated', p.generatedOn]]} />
        {p.notCompleted.length > 0 && <Text style={{ ...w(700), color: '#B91C1C', marginTop: px(4) }}>Not completed: {p.notCompleted.join(', ')}. These months are not in the balance below.</Text>}
        <Section title="Month by month (USD)" w={w} top={6}>
          <Table w={w}
            cols={[{ label: 'Month', w: '18%' }, { label: 'SOA total', w: '18%', right: true }, { label: 'Give-backs deducted', w: '20%', right: true }, { label: 'Payment receipt', w: '24%' }, { label: 'Closing balance', w: '20%', right: true }]}
            rows={p.months} total={['Opening balance ' + p.opening, '', '', 'Closing balance 31 March', p.closing]} />
        </Section>
        <Section title="Give-backs of the year" w={w} top={8}>
          <Table w={w}
            cols={[{ label: 'Booking', w: '24%' }, { label: 'Container', w: '22%' }, { label: 'Type', w: '20%' }, { label: 'Owed (USD)', w: '16%', right: true }, { label: 'Status', w: '18%' }]}
            rows={p.givebacks.length ? p.givebacks : [['—', '', 'No give-backs', '', '']]} />
        </Section>
        <View wrap={false} style={{ marginTop: px(22), borderTopWidth: 0.8, borderTopColor: C.line, paddingTop: px(8) }}>
          <Text style={{ ...w(700) }}>Balance agreed. Name, signature, stamp, date</Text>
          <View style={{ height: px(60) }} />
          <Text style={note(w)}>For {p.agent}</Text>
        </View>
        <Footer w={w} left={`${p.company.legalName} · Year-end statement ${p.fy} · version ${p.version} · ${p.generatedOn}`} right="Computer-generated statement" />
      </Page>
    </Document>
  )
}
