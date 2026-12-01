import { Document, Page, Text, View } from '@react-pdf/renderer'
import type { Fonts } from './InvoiceDocument'
import { C, Footer, LH, Letterhead, PAGE_PAD, Section, Table, TitleRow, note, px, sz, weightOf, type CompanyBlock } from './docKit'

/** One agent's Statement of Account for a month, in the CAN / Freight Certificate style: summary, then every charge line. USD only. */
export interface SoaPdfPayload {
  company: CompanyBlock
  agent: string
  monthTitle: string
  status: string
  agreementRef: string
  finalisedBy: string
  draft?: boolean
  summary: { rows: { label: string; collections: string; expenses: string; balance: string; review: string }[]; collections: string; expenses: string; balance: string; opening: string; net: string; giveBacks?: string; disputed?: string; carried?: string[][] }
  counts: { matching: number; above: number; below?: number; noRate: number }
  lines: string[][]
  generatedOn: string
}

export function SoaDocument({ p, f, logo }: { p: SoaPdfPayload; f: Fonts; logo: string | null }) {
  const w = weightOf(f)
  return (
    <Document title={`Statement of Account ${p.agent} ${p.monthTitle}`} author={p.company.legalName}>
      <Page size="A4" style={{ ...PAGE_PAD, ...w(400), fontSize: sz(8.6), color: C.ink, lineHeight: LH }}>
        {p.draft && <Text fixed style={{ position: 'absolute', top: 330, left: 60, fontSize: 110, color: '#E5E7EB', transform: 'rotate(-35deg)', ...w(700) }}>DRAFT</Text>}
        <Letterhead c={p.company} logo={logo} w={w} />
        <TitleRow w={w} title="STATEMENT OF ACCOUNT" sub={`${p.agent} · ${p.monthTitle}`}
          refs={[['Agent', p.agent], ['Month', p.monthTitle], ['Status', p.status], ['Agreement', p.agreementRef || '—']]} />

        <Section title="Summary (USD)" w={w} top={6}>
          <Table w={w}
            cols={[{ label: 'Section', w: '40%' }, { label: 'Collections', w: '16%', right: true }, { label: 'Expenses', w: '16%', right: true }, { label: 'Balance', w: '16%', right: true }, { label: 'To review', w: '12%', right: true }]}
            rows={p.summary.rows.map((r) => [r.label, r.collections, r.expenses, r.balance, r.review])}
            total={['Balance due to / from line', p.summary.collections, p.summary.expenses, p.summary.balance, '']} />
          {(p.summary.carried ?? []).map((c) => <View key={c[0]} wrap={false} style={{ marginTop: px(4), flexDirection: 'row', justifyContent: 'space-between' }}><Text style={{ ...w(400) }}>{c[0]}</Text><Text style={{ ...w(700) }}>{c[1]}</Text></View>)}
          {p.summary.giveBacks !== undefined && <View wrap={false} style={{ marginTop: px(4), flexDirection: 'row', justifyContent: 'space-between' }}><Text style={{ ...w(400) }}>Less: give-backs</Text><Text style={{ ...w(700) }}>- {p.summary.giveBacks}</Text></View>}
          {p.summary.disputed && p.summary.disputed !== '0.00' && <View wrap={false} style={{ marginTop: px(4), flexDirection: 'row', justifyContent: 'space-between' }}><Text style={{ ...w(400) }}>Disputed, not deducted</Text><Text style={{ ...w(700) }}>{p.summary.disputed}</Text></View>}
          <View wrap={false} style={{ marginTop: px(6), flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={{ ...w(400) }}>Previous balance brought forward</Text><Text style={{ ...w(700) }}>{p.summary.opening}</Text>
          </View>
          <View wrap={false} style={{ marginTop: px(4), flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={{ ...w(700), color: C.blue, fontSize: sz(10) }}>NET PAYABLE (USD)</Text><Text style={{ ...w(700), color: C.blue, fontSize: sz(10) }}>{p.summary.net}</Text>
          </View>
          <Text style={{ ...note(w), marginTop: px(4) }}>OK {p.counts.matching} · OVER {p.counts.above} · UNDER {p.counts.below ?? 0} · NO RATE {p.counts.noRate}</Text>
        </Section>

        <Section title="Charge lines" w={w} top={8}>
          <Table w={w}
            cols={[{ label: 'Shipment', w: '15%' }, { label: 'Sec.', w: '5%' }, { label: 'Charge', w: '26%' }, { label: 'Cont.', w: '6%' }, { label: 'Billed', w: '12%', right: true }, { label: 'Agreed', w: '12%', right: true }, { label: 'Diff.', w: '10%', right: true }, { label: 'Check', w: '14%' }]}
            rows={p.lines.length ? p.lines : [['—', '', 'No charge lines', '', '', '', '', '']]} />
        </Section>
        <Footer w={w} left={`${p.company.legalName} · Statement of Account · ${p.finalisedBy ? `Finalised by ${p.finalisedBy}` : 'Draft: not final'} · ${p.generatedOn}`} right="Computer-generated statement" />
      </Page>
    </Document>
  )
}
