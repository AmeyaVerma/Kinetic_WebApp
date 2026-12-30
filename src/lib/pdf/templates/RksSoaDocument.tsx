import { Document, Page, Text, View } from '@react-pdf/renderer'
import type { Fonts } from './InvoiceDocument'
import { C, CW_LANDSCAPE, ContentW, Footer, KV, LH, Letterhead, PAGE_PAD, Section, Table, TitleRow, px, sz, weightOf, type CompanyBlock } from './docKit'
import { amt, type FileSheet } from '../../rksSoa'

const text = (v: string | number | null | undefined) => (typeof v === 'number' ? amt(v) : v ?? '')

/** The agent SOA on paper, landscape. It prints exactly the tables it is given, so the agent's copy holds only what lib/rksSoa agentCopy allows. */
export function RksSoaDocument({ f, logo, company, title, sub, refs, sheets, draft, foot, currency = 'USD' }: { f: Fonts; logo: string | null; company: CompanyBlock; title: string; sub: string; refs: [string, string][]; sheets: FileSheet[]; draft: boolean; foot: string; currency?: string }) {
  const w = weightOf(f)
  return (
    <Document title={`${title} ${sub}`} author={company.legalName}>
      <Page size="A4" orientation="landscape" style={{ ...PAGE_PAD, ...w(400), fontSize: sz(8), color: C.ink, lineHeight: LH }}>
        <ContentW.Provider value={CW_LANDSCAPE}>
          {draft && <Text fixed style={{ position: 'absolute', top: 220, left: 230, fontSize: 110, color: '#E5E7EB', transform: 'rotate(-25deg)', ...w(700) }}>DRAFT</Text>}
          <Letterhead c={company} logo={logo} w={w} />
          <TitleRow w={w} title={title} sub={sub} refs={refs} />
          {sheets.map((s, n) => {
            const sum = s.cols.reduce((n, c) => n + c.w, 0)
            return (
              <View key={s.name} break={n === 1}><Section title={`${s.name} (${s.currency ?? currency})`} w={w} top={8}>
                <Table w={w} grow={3} cols={s.cols.map((c) => ({ label: c.label, w: `${(c.w / sum) * 100}%`, right: c.num }))} rows={s.rows.length ? s.rows.map((r) => r.map(text)) : [s.cols.map((_, i) => (i === 0 ? 'None' : ''))]} total={s.total?.map(text)} />
                {!!s.foot?.length && (
                  <View wrap={false} style={{ alignSelf: 'flex-end', width: 250, marginTop: px(8) }}>
                    {s.foot.map(([k, v], i) => { const last = i === s.foot!.length - 1; return <KV key={k + i} top={3} k={k} v={amt(v)} w={w} kStyle={last ? { ...w(700), color: C.blue, fontSize: sz(10) } : undefined} vStyle={last ? { color: C.blue, fontSize: sz(10) } : undefined} /> })}
                  </View>
                )}
              </Section></View>
            )
          })}
          <Footer w={w} left={`${company.legalName} · ${foot}`} right="Computer-generated statement" />
        </ContentW.Provider>
      </Page>
    </Document>
  )
}
