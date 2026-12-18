import { Document, Page, Text } from '@react-pdf/renderer'
import type { Fonts } from './InvoiceDocument'
import { C, Footer, KV, LH, Letterhead, PAGE_PAD, Section, Table, TitleRow, note, px, sz, weightOf, type CompanyBlock } from './docKit'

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
          {(p.summary.carried ?? []).map((c) => <KV key={c[0]} top={4} k={c[0]} v={c[1]} w={w} />)}
          {p.summary.giveBacks !== undefined && <KV top={4} k="Less: give-backs" v={`- ${p.summary.giveBacks}`} w={w} />}
          {p.summary.disputed && p.summary.disputed !== '0.00' && <KV top={4} k="Disputed, not deducted" v={p.summary.disputed} w={w} />}
          <KV top={6} k="Previous balance brought forward" v={p.summary.opening} w={w} />
          <KV top={4} k="NET PAYABLE (USD)" v={p.summary.net} w={w} kStyle={{ ...w(700), color: C.blue, fontSize: sz(10) }} vStyle={{ color: C.blue, fontSize: sz(10) }} />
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
