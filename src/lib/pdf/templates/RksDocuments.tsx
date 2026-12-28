import { Document, Page, Text, View } from '@react-pdf/renderer'
import type { Fonts } from './InvoiceDocument'
import { C, CW, Footer, Grid, LH, Letterhead, PAGE_PAD, Section, Table, TitleRow, cellW, note, px, sz, weightOf, type CompanyBlock, type TableLayout } from './docKit'
import { FitText } from '../components/FitText'

/**
 * The Cargo Arrival Notice and the Freight Certificate, built to the formats approved by Siddharth on 28 Nov 2026
 * (docs/rks/documents/CAN_v2.pdf and FreightCertificate_v2.pdf). The only difference from the approval copies is that the
 * "FORMAT SAMPLE DATA" watermark is not printed. Neither document is signed (they say so). Every value comes from the payload.
 */
export interface DocCommon {
  number: string
  issue_date: string
  job_no: string
  issued_by: string
  issued_at: string
  revision: number
  revision_label: string
  company: CompanyBlock
}
export interface CanContainer { no: string; size: string; seal: string; description: string; packages: string; gross: string; net: string }
export interface CanPayload extends DocCommon {
  consignee_name: string; consignee_address: string; consignee_ids: string; notify: string; shipper: string; cha: string
  eta_pod: string; vessel_voyage: string; igm: string; igm_item: string; free_days: string; free_time_ends: string; free_time_est: boolean
  cfs: string; empty_yard: string; pol: string; etd_pol: string; pod: string; place_of_delivery: string
  hbl_no: string; mbl_line: string; shipment_type: string; hbl_terms: string
  /** The number the form edits; the text above and the end date are worked out from it and the discharge date. */
  free_days_n?: string
  /** what the free days run from, when that is not the discharge */
  free_from?: string
  discharge_iso?: string
  containers: CanContainer[]
  totals: { count: string; packages: string; gross: string; net: string }
}
export interface FcPayload extends DocCommon {
  shipper_name: string; shipper_address: string; consignee_name: string; consignee_address: string
  bl_no: string; bl_date: string; vessel_voyage: string; pol: string; pod: string; goods: string
  containers: { no: string; size: string }[]
  containers_heading: string
  freight: { description: string; basis: string; qty: string; currency: string; rate: string; amount: string }[]
  terms: string
  total: string
  currency: string
  words: string
}

/** The company a paper is from. Kinetic freight uses the same two papers, so RKS's name must not stand on them. */
const firmOf = (c: CompanyBlock) => (/\bRKS\b/i.test(c.legalName) || !c.legalName ? { name: 'RKS Global Logistics Private Limited', short: 'RKS', job: 'RKS job no.' } : { name: c.legalName, short: c.legalName, job: 'Job no.' })
const dash = (v: string | undefined | null) => (v && v.trim() ? v : '—')

function PartyCell({ label, name, lines, w }: { label: string; name: string; lines: string[]; w: ReturnType<typeof weightOf> }) {
  const bw = cellW(2)
  return (
    <>
      <Text style={{ ...w(400), fontSize: sz(6.8), color: C.muted, textTransform: 'uppercase', letterSpacing: 0.3 }}>{label}</Text>
      <FitText bw={bw} style={{ ...w(700), fontSize: sz(8.6) }}>{dash(name)}</FitText>
      {lines.filter(Boolean).map((l, i) => <FitText key={i} bw={bw} style={{ ...w(400), fontSize: sz(8.6) }}>{l}</FitText>)}
    </>
  )
}

/** Width of one of the two side-by-side blocks under the CAN's table, and of the text in its bordered payment box. */
const HALF = (CW - px(10)) / 2
const PAY_W = HALF - px(16) - 1.5
/** The contact or issued-by line at the foot, beside the company's sign-off on the right. */
const FOOT_W = CW - 215
const FOOT_STYLE = { flex: 1, paddingRight: px(10) }

export function CanDocument({ p, f, logo, lay }: { p: CanPayload; f: Fonts; logo: string | null; lay?: TableLayout }) {
  const w = weightOf(f)
  const c = p.company
  const terms = [
    `Dates above are estimates from the carrier and may change without notice. ${firmOf(c).short} is not liable for any change in vessel schedule.`,
    "Cargo not cleared within the time allowed by law may be auctioned or sold by the custodian, at the consignee's cost, risk and consequences.",
    "Detention is charged from the end of the free time until the empty container is returned, at the line's prevailing tariff.",
    'Any discrepancy in the details above must be reported within 24 hours of receipt of this notice.',
  ]
  const bring = [
    'Original HBL duly endorsed, or confirmation of telex release / seaway bill',
    "Authority letter on the consignee's letterhead for the person or CHA collecting",
    'KYC (IEC, GSTIN, PAN) if this is your first shipment with us',
    'Proof of payment of all applicable charges',
  ]
  return (
    <Document title={`Cargo Arrival Notice ${p.number}`} author={c.legalName}>
      <Page size="A4" style={{ ...PAGE_PAD, ...w(400), fontSize: sz(8.6), color: C.ink, lineHeight: LH }}>
        <Letterhead c={c} logo={logo} w={w} />
        <TitleRow w={w} title="CARGO ARRIVAL NOTICE" sub="Advance notice of arrival of your consignment at the port of discharge"
          refs={[['CAN no.', p.number], ['Date of issue', p.issue_date], [firmOf(c).job, p.job_no], ['Revision', p.revision_label]]} />

        <Section title="Parties" w={w} top={4}>
          <Grid w={w} cols={2} cells={[
            { k: 'Consignee', node: <PartyCell label="" name={p.consignee_name} lines={[p.consignee_address, p.consignee_ids]} w={w} /> },
            { k: 'Notify party', v: dash(p.notify), party: true },
            { k: 'Shipper', v: dash(p.shipper), party: true },
            { k: 'Customs broker (CHA)', v: dash(p.cha), party: true },
          ]} />
        </Section>

        <Section title="Arrival" w={w}>
          <Grid w={w} cols={4} cells={[
            { k: 'ETA at port of discharge', v: p.eta_pod, hl: true, big: true },
            { k: 'Vessel / voyage', v: dash(p.vessel_voyage) },
            { k: 'IGM no. / date', v: dash(p.igm) },
            { k: 'IGM item no.', v: dash(p.igm_item) },
            { k: 'Free days (detention)', v: dash(p.free_days) },
            { k: p.free_time_est ? 'Free time ends (est.)' : 'Free time ends', v: dash(p.free_time_ends) },
            { k: 'CFS / terminal', v: dash(p.cfs) },
            { k: 'Empty return yard', v: dash(p.empty_yard) },
          ]} />
        </Section>

        <Section title="Routing and documents" w={w}>
          <Grid w={w} cols={4} cells={[
            { k: 'Port of loading', v: dash(p.pol) },
            { k: 'ETD port of loading', v: dash(p.etd_pol) },
            { k: 'Port of discharge', v: dash(p.pod) },
            { k: 'Place of delivery', v: dash(p.place_of_delivery) },
            { k: 'HBL no.', v: dash(p.hbl_no) },
            { k: 'MBL no. / shipping line', v: dash(p.mbl_line) },
            { k: 'Shipment type / terms', v: dash(p.shipment_type) },
            { k: 'HBL freight terms', v: dash(p.hbl_terms) },
          ]} />
        </Section>

        <Section title="Cargo and containers" w={w}>
          <Table w={w} lay={lay}
            cols={[
              { label: 'Container no.', w: '16%' }, { label: 'Size / type', w: '11%' }, { label: 'Seal no.', w: '9%' }, { label: 'Description of goods', w: '24%' },
              { label: 'Packages', w: '12%', right: true }, { label: 'Gross wt (kg)', w: '14%', right: true }, { label: 'Net wt (kg)', w: '14%', right: true },
            ]}
            rows={p.containers.map((k) => [k.no, k.size, dash(k.seal), k.description, k.packages, k.gross, k.net])}
            total={[p.totals.count, '', '', '', p.totals.packages, p.totals.gross, p.totals.net]} />
        </Section>

        <View wrap={false} style={{ flexDirection: 'row', marginTop: px(6) }}>
          <View style={{ flex: 1, marginRight: px(10) }}>
            <Text style={{ ...w(700), fontSize: sz(8), textTransform: 'uppercase', letterSpacing: 0.6, color: C.navy, borderLeftWidth: px(3), borderLeftColor: C.orange, borderLeftStyle: 'solid', paddingLeft: px(6), marginBottom: px(3) }}>To collect the Delivery Order, bring</Text>
            {bring.map((t, i) => (
              <View key={i} style={{ flexDirection: 'row', marginBottom: 1.1, paddingLeft: px(4) }}>
                <Text style={{ width: px(14) }}>•</Text>
                <Text style={{ flex: 1 }}>{t}</Text>
              </View>
            ))}
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ ...w(700), fontSize: sz(8), textTransform: 'uppercase', letterSpacing: 0.6, color: C.navy, borderLeftWidth: px(3), borderLeftColor: C.orange, borderLeftStyle: 'solid', paddingLeft: px(6), marginBottom: px(3) }}>Payment</Text>
            <View style={{ borderWidth: 0.75, borderColor: C.line, borderStyle: 'solid', borderRadius: 3, paddingVertical: px(5), paddingHorizontal: px(8) }}>
              <Text>NEFT / RTGS / IMPS, cheque or demand draft in favour of</Text>
              <FitText bw={PAY_W} fs={sz(8.6)} style={w(700)}>{c.legalName}</FitText>
              <FitText bw={PAY_W} fs={sz(8.6)}>{[c.bankName.split(' ').map((x) => (x.toUpperCase() === 'BANK' ? 'Bank' : x)).join(' '), c.bankAccount && `A/c ${c.bankAccount}`, c.bankIfsc && `IFSC ${c.bankIfsc}`].filter(Boolean).join(' · ')}</FitText>
              <Text style={note(w)}>Quote the CAN no. or HBL no. as the payment reference.</Text>
            </View>
          </View>
        </View>

        <Section title="Terms" w={w}>
          {terms.map((t, i) => (
            <View key={i} style={{ flexDirection: 'row', marginBottom: 1.1, paddingLeft: px(4) }}>
              <Text style={{ width: px(14) }}>{i + 1}.</Text>
              <Text style={{ flex: 1 }}>{t}</Text>
            </View>
          ))}
        </Section>

        <View wrap={false} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: px(12) }}>
          <View style={FOOT_STYLE}>
            <FitText bw={FOOT_W} fs={sz(8.6)}>Imports desk: <Text style={w(700)}>{c.tel}</Text> · <Text style={w(700)}>{c.email}</Text></FitText>
            <FitText bw={FOOT_W} style={note(w)}>Issued by: {p.issued_by} · {p.issued_at}</FitText>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={w(700)}>For {firmOf(c).name}</Text>
            <Text style={note(w)}>Computer-generated notice. No signature required.</Text>
          </View>
        </View>

        <Footer w={w} left={`Registered office: ${c.registeredOffice}`} right={p.number} />
      </Page>
    </Document>
  )
}

export function FreightCertDocument({ p, f, logo }: { p: FcPayload; f: Fonts; logo: string | null }) {
  const w = weightOf(f)
  const c = p.company
  const rows: { no: string; size: string }[][] = []
  for (let i = 0; i < p.containers.length; i += 4) rows.push(p.containers.slice(i, i + 4))
  return (
    <Document title={`Freight Certificate ${p.number}`} author={c.legalName}>
      <Page size="A4" style={{ ...PAGE_PAD, ...w(400), fontSize: sz(9), color: C.ink, lineHeight: LH }}>
        <Letterhead c={c} logo={logo} w={w} />
        <TitleRow w={w} title="FREIGHT CERTIFICATE" sub="Issued for customs assessment and documentary purposes"
          refs={[['Certificate no.', p.number], ['Date of issue', p.issue_date], [firmOf(c).job, p.job_no], ['Revision', p.revision_label]]} />
        <Text style={{ ...w(700), marginTop: px(4) }}>To whom it may concern</Text>

        <Section title="1. Parties" w={w} top={11}>
          <Grid w={w} cols={2} cells={[
            { k: 'Shipper', node: <PartyCell label="" name={p.shipper_name} lines={[p.shipper_address]} w={w} /> },
            { k: 'Consignee', node: <PartyCell label="" name={p.consignee_name} lines={[p.consignee_address]} w={w} /> },
          ]} />
        </Section>

        <Section title="2. Shipment" w={w} top={11}>
          <Grid w={w} cols={3} cells={[
            { k: 'Bill of lading no.', v: dash(p.bl_no) },
            { k: 'B/L date (shipped on board)', v: dash(p.bl_date) },
            { k: 'Vessel / voyage', v: dash(p.vessel_voyage) },
            { k: 'Port of loading', v: dash(p.pol) },
            { k: 'Port of discharge', v: dash(p.pod) },
            { k: 'Description of goods', v: dash(p.goods) },
          ]} />
        </Section>

        <Section title={`3. Containers (${p.containers_heading})`} w={w} top={11}>
          <View style={{ borderWidth: 0.75, borderColor: C.line, borderStyle: 'solid', borderRadius: 3, overflow: 'hidden' }}>
            {rows.map((row, ri) => (
              <View key={ri} wrap={false} style={{ flexDirection: 'row' }}>
                {[0, 1, 2, 3].map((ci) => {
                  const k = row[ci]
                  const n = ri * 4 + ci + 1
                  return (
                    <View key={ci} style={{ width: '25%', flexDirection: 'row', paddingVertical: px(3), paddingHorizontal: px(7), borderRightWidth: ci === 3 ? 0 : 0.75, borderRightColor: C.line, borderRightStyle: 'solid', borderBottomWidth: ri === rows.length - 1 ? 0 : 0.75, borderBottomColor: C.line, borderBottomStyle: 'solid' }}>
                      {k && <Text style={{ color: C.muted, width: px(18) }}>{n}</Text>}
                      {k && <FitText bw={cellW(4) - px(18)} fs={sz(9)} style={{ flex: 1 }}>{k.no}</FitText>}
                    </View>
                  )
                })}
              </View>
            ))}
          </View>
        </Section>

        <Section title="4. Freight" w={w} top={11}>
          <Table w={w}
            cols={[
              { label: 'Description', w: '38%' }, { label: 'Basis', w: '20%' }, { label: 'Qty', w: '8%', right: true },
              { label: 'Cur.', w: '8%' }, { label: 'Rate', w: '12%', right: true }, { label: 'Amount', w: '14%', right: true },
            ]}
            rows={p.freight.map((r) => [r.description, r.basis, r.qty, r.currency, r.rate, r.amount])}
            total={[`Total ocean freight (${p.terms || '—'})`, '', '', '', '', `${p.currency} ${p.total}`]} />
          <FitText bw={CW} fs={sz(9)} wrap={false} style={{ ...w(600), marginTop: px(3) }}>{p.words}</FitText>
          <Text style={note(w)}>Freight only. Excludes origin and destination local charges, insurance and duties.</Text>
        </Section>

        <View wrap={false} style={{ marginTop: px(12), paddingVertical: px(8), paddingHorizontal: px(10), backgroundColor: C.soft, borderRadius: 3, borderLeftWidth: px(3), borderLeftColor: C.blue, borderLeftStyle: 'solid' }}>
          <Text>We certify that the ocean freight stated above was charged for the carriage of the above containers under the bill of lading stated, and that these details are true and correct as per our records. This certificate is issued at the request of the consignee for customs clearance and documentary purposes only, and carries no other liability.</Text>
        </View>

        <View wrap={false} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: px(18) }}>
          <View style={FOOT_STYLE}>
            <Text style={w(700)}>For {firmOf(c).name}</Text>
            <FitText bw={FOOT_W} style={note(w)}>Issued by: {p.issued_by} · {p.issued_at}</FitText>
          </View>
          <Text style={note(w)}>Computer-generated certificate. No signature required.</Text>
        </View>

        <Footer w={w} left={`Verify this certificate: ${c.email}, quoting the certificate no.`} right={p.number} />
      </Page>
    </Document>
  )
}

/**
 * The Delivery Order request, the Job order and the HBL draft: the same letterhead, title block, grids, table and footer as the
 * CAN and the Freight Certificate, built from one DocSpec (see src/lib/docSpec.ts).
 */
export function GenericDocument({ spec, f, logo }: { spec: import('../../docSpec').DocSpec; f: Fonts; logo: string | null }) {
  const w = weightOf(f)
  const c = spec.company
  const number = spec.refs[0]?.[1] ?? ''
  return (
    <Document title={`${spec.title} ${number}`} author={c.legalName}>
      <Page size="A4" style={{ ...PAGE_PAD, ...w(400), fontSize: sz(9), color: C.ink, lineHeight: LH }}>
        <Letterhead c={c} logo={logo} w={w} />
        <TitleRow w={w} title={spec.title} sub={spec.subtitle} refs={spec.refs} />
        {spec.sections.map((sec, i) => (
          <Section key={i} title={`${i + 1}. ${sec.title}`} w={w} top={11}>
            {sec.rows && <Grid w={w} cols={2} cells={sec.rows.map(([k, v]) => ({ k: k || ' ', v: v || '—' }))} />}
            {sec.table && (
              <Table w={w} cols={sec.table.cols.map((label, ci) => ({ label, w: `${100 / sec.table!.cols.length}%`, right: ci === sec.table!.cols.length - 1 && /amount|kg|qty/i.test(label) }))} rows={sec.table.rows} />
            )}
          </Section>
        ))}
        <View wrap={false} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: px(18) }}>
          <View style={FOOT_STYLE}><FitText bw={FOOT_W} fs={sz(9)} style={w(700)}>For {c.legalName}</FitText></View>
          <Text style={note(w)}>Computer-generated document. No signature required.</Text>
        </View>
        <Footer w={w} left={`Registered office: ${c.registeredOffice}`} right={number} />
      </Page>
    </Document>
  )
}
