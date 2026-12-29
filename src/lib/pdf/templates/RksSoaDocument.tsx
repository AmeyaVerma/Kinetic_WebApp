import { Document, Page, Text, View } from '@react-pdf/renderer'
import type { Fonts } from './InvoiceDocument'
import { C, CW_LANDSCAPE, ContentW, Footer, Grid, KV, LH, Letterhead, PAGE_PAD, Section, Table, TitleRow, px, sz, weightOf, type CompanyBlock } from './docKit'
import { amt, dmy, type FileSheet, type NoteBl, type RebateInvoice } from '../../rksSoa'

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
              <View key={s.name} break={n === 1}><Section title={`${s.name} (${currency})`} w={w} top={8}>
                <Table w={w} cols={s.cols.map((c) => ({ label: c.label, w: `${(c.w / sum) * 100}%`, right: c.num }))} rows={s.rows.length ? s.rows.map((r) => r.map(text)) : [s.cols.map((_, i) => (i === 0 ? 'None' : ''))]} total={s.total?.map(text)} />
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

/** The lines of a note that names its House BLs below: the BL stands on a line only when the lines are for different BLs. */
function NoteLines({ w, inv, cur }: { w: ReturnType<typeof weightOf>; inv: RebateInvoice; cur: string }) {
  const per = inv.bls!.length > 1 && inv.lines.some((l) => l.ref), sum = { label: `Amount (${cur})`, w: '22%', right: true }
  return per ? <Table w={w} cols={[{ label: 'For', w: '48%' }, { label: 'HBL no.', w: '30%' }, sum]} rows={inv.lines.map((l) => [l.what, l.bl ?? (l.ref ? `${l.ref}, HBL pending` : 'All below'), amt(l.amount)])} total={['Total', '', amt(inv.amount)]} />
    : <Table w={w} cols={[{ label: 'For', w: '78%' }, sum]} rows={inv.lines.map((l) => [l.what, amt(l.amount)])} total={['Total', amt(inv.amount)]} />
}

/** Always on a debit note to an agent, per shipment: our booking no., the line's booking no. (freight only: on NVOCC we are the line), HBL no. and the containers. */
function NoteShipments({ w, bls }: { w: ReturnType<typeof weightOf>; bls: NoteBl[] }) {
  const line = bls.some((b) => b.line_no != null)
  const boxes = (b: NoteBl) => { const mixed = new Set(b.boxes.map((x) => x.size)).size > 1; return b.boxes.filter((x) => x.no).map((x) => (mixed && x.size ? `${x.no} (${x.size})` : x.no)).join(', ') || 'Pending' }
  return <Table w={w} cols={[{ label: 'Booking no.', w: line ? '16%' : '17%' }, ...(line ? [{ label: 'Line bkg no.', w: '14%' }] : []), { label: 'HBL no.', w: line ? '18%' : '21%' }, { label: 'POL to POD', w: line ? '14%' : '19%' }, { label: 'Containers', w: line ? '10%' : '13%' }, { label: 'Container numbers', w: line ? '28%' : '30%' }]}
    rows={bls.map((b) => [b.ref, ...(line ? [b.line_no || 'Pending'] : []), b.hbl ?? 'HBL pending', [b.pol, b.pod].filter(Boolean).join(' to '), b.mix ?? 'Pending', boxes(b)])} />
}

/** The rebate we bill to an agent: a debit note of its own, so it names no original invoice. */
export function RebateInvoiceDocument({ f, logo, company, inv, monthName, bank, sub }: { sub?: string; f: Fonts; logo: string | null; company: CompanyBlock; inv: RebateInvoice; monthName: string; /** the bank lines of another issuer than this company (SQL 3542) */ bank?: { k: string; v: string }[] }) {
  const w = weightOf(f), cur = inv.currency ?? 'USD'
  return (
    <Document title={`Debit note ${inv.invoice_no}`} author={company.legalName}>
      <Page size="A4" style={{ ...PAGE_PAD, ...w(400), fontSize: sz(8.6), color: C.ink, lineHeight: LH }}>
        <Letterhead c={company} logo={logo} w={w} />
        <TitleRow w={w} title="DEBIT NOTE" sub={sub ? sub : bank && inv.currency ? `Agent account for bookings of ${monthName}` : `Rebates for bookings of ${monthName}`} refs={[['Number', inv.invoice_no], ['Date', dmy(inv.invoice_date)], ['Currency', cur]]} />
        <Section title="Bill to" w={w}>
          <Grid w={w} cols={2} cells={[{ k: 'Agent', v: inv.bill_to_name, party: true }, { k: 'Country', v: inv.bill_to_country }, { k: 'Address', v: inv.bill_to_address ?? '' }, ...(bank ? [] : [{ k: 'LUT number', v: inv.lut_number }])]} />
        </Section>
        <Section title="Details" w={w} top={8}>
          {inv.bls?.length ? <NoteLines w={w} inv={inv} cur={cur} /> : <Table w={w} cols={[{ label: 'For', w: '26%' }, { label: 'Booking no.', w: '20%' }, { label: 'BL no.', w: '24%' }, { label: 'Containers', w: '14%' }, { label: `Amount (${cur})`, w: '16%', right: true }]}
            rows={inv.lines.map((l) => [l.what, l.ref ?? '', l.bl ?? '', l.mix ?? '', amt(l.amount)])} total={['Total', '', '', '', amt(inv.amount)]} />}
          <KV top={8} k="Total in words" v={inv.amount_in_words ?? ''} w={w} />
        </Section>
        {!!inv.bls?.length && (
          <Section title={`Shipments (${inv.bls.length})`} w={w} top={8}>
            <NoteShipments w={w} bls={inv.bls} />
          </Section>
        )}
        <Section title="Bank details" w={w} top={8}>
          <Grid w={w} cols={3} cells={bank ?? [{ k: 'Bank', v: company.bankName }, { k: 'Account no.', v: company.bankAccount }, { k: 'IFSC', v: company.bankIfsc }]} />
        </Section>
        <Footer w={w} left={`${company.legalName} · Debit note ${inv.invoice_no}`} right="Computer-generated document" />
      </Page>
    </Document>
  )
}
