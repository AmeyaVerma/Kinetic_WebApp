import { Fragment } from 'react'
import { Document, Page, Text, View } from '@react-pdf/renderer'
import type { MdReport, RCard, RTable } from '../../mdReport'
import type { Fonts } from './InvoiceDocument'
import { C, CW, Footer, LH, Letterhead, PAGE_PAD, Table, TitleRow, note, sz, weightOf, type CompanyBlock, type W } from './docKit'

/** The month-end MD report (January change 41): one PDF of the whole month, in the look of the other papers. Figures as numbers, no charts. */
const plain = (s: string) => s.replace(/\(₹\)/g, '(Rs)').replace(/₹\s?/g, 'Rs ') // the PDF's font has no clean rupee sign
const GAP = 8.3

function Cards({ list, w }: { list: RCard[]; w: W }) {
  return <View wrap={false} style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 }}>{list.map((c) => <View key={c.label} style={{ width: (CW - GAP * (list.length - 1)) / list.length, borderWidth: 0.75, borderColor: C.line, borderStyle: 'solid', borderRadius: 5, paddingVertical: 7, paddingHorizontal: 8 }}>
    <Text style={{ ...w(400), fontSize: 8, color: C.muted }}>{c.label}</Text>
    <Text style={{ ...w(700), fontSize: 13.5, lineHeight: 1.3, color: C.ink, marginTop: 1.5 }}>{plain(c.value)}</Text>
    <Text style={{ ...w(400), fontSize: 7.4, color: C.muted, marginTop: 1 }}>{plain(c.sub)}</Text>
  </View>)}</View>
}
function Block({ t, w }: { t: RTable; w: W }) {
  // no box around them: a heading moves to the next page with its table only when it stands beside what comes before it
  return <>
    <Text minPresenceAhead={74} style={{ ...w(700), fontSize: 9.2, color: C.ink, marginTop: 9, marginBottom: 3.5 }}>{plain(t.title)}</Text>
    {t.rows.length ? <Table w={w} cols={t.cols.map((c) => ({ label: plain(c.label), w: `${c.w}%`, right: c.right }))} rows={t.rows.map((r) => r.map(plain))} total={t.total?.map(plain)} />
      : <Text style={{ ...note(w), fontSize: 8.4 }}>{plain(t.none)}</Text>}
    {t.notes?.map((x) => <Text key={x} style={{ ...note(w), marginTop: 3 }}>{plain(x)}</Text>)}
  </>
}

export function MdReportDocument({ r, company, logo, f, day }: { r: MdReport; company: CompanyBlock; logo: string | null; f: Fonts; /** the day it was made, in words */ day: string }) {
  const w = weightOf(f)
  return <Document title={`MD report ${r.month}`} author={company.legalName}>
    <Page size="A4" style={{ ...PAGE_PAD, ...w(400), fontSize: sz(8.6), color: C.ink, lineHeight: LH }}>
      <Letterhead c={company} logo={logo} w={w} />
      <TitleRow w={w} title="MD REPORT" sub={r.month} refs={[['Month', r.month], ['Made on', `${day}${r.by ? `, by ${r.by}` : ''}`], ['Outstanding, funds, alerts', `as on ${day}`], ['For', 'Admins only']]} />
      <Cards list={r.cover} w={w} />
      <View wrap={false} style={{ marginTop: 9 }}>
        <Text style={{ ...w(700), fontSize: 9.2, marginBottom: 2 }}>Inside</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>{r.sections.map((s, i) => <Text key={s.inside} style={{ width: '50%', fontSize: 8.4, color: C.muted, paddingRight: 8, marginTop: 1.5 }}>{i + 1}. {s.inside}</Text>)}</View>
      </View>
      {r.sections.map((s, i) => <Fragment key={s.title}>
        <View minPresenceAhead={s.cards ? 150 : 104} style={{ marginTop: 15, borderBottomWidth: 1.2, borderBottomColor: C.blue, borderBottomStyle: 'solid', paddingBottom: 2.5 }}><Text style={{ ...w(700), fontSize: 12, lineHeight: 1.25, color: C.blue }}>{i + 1}. {s.title}</Text></View>
        {s.cards && <Cards list={s.cards} w={w} />}
        {s.tables.map((t) => <Block key={t.title} t={t} w={w} />)}
      </Fragment>)}
      <Footer w={w} left={`${company.legalName} · ${r.month} · made on ${day} · for Admins only`} right="MD report" />
    </Page>
  </Document>
}
