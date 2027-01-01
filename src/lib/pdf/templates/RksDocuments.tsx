import { Document, Page, Text, View } from '@react-pdf/renderer'
import { forCompany, type Fonts } from './InvoiceDocument'
import { C, CW, Footer, Grid, Letterhead, PAGE_PAD, Section, Table, TitleRow, note, weightOf, type CompanyBlock, type TableLayout } from './docKit'
import { FitText } from '../components/FitText'
import { BoxLabel, HALF_GAP, boxStyle, halfInner } from './paperLook'

/**
 * The Cargo Arrival Notice: the wording approved on 28 Nov 2026 (docs/rks/documents/CAN_v2.pdf) on the invoice's format (31 Dec 2026); the Freight Certificate
 * stands in FreightCertDocument.tsx, on the invoice's format. The only difference from the approval copies is that the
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
  /** siddharth, 30 Dec 2026: the freight per container only. The certificate never carries a quantity, an amount or a total. */
  freight: { description: string; basis: string; currency: string; rate: string }[]
  terms: string
  currency: string
  /** the rate per container in words, when there is one rate */
  words: string
}

/** The company a paper is from. Kinetic freight uses the same two papers, so RKS's name must not stand on them. */
const firmOf = (c: CompanyBlock) => (/\bRKS\b/i.test(c.legalName) || !c.legalName ? { name: 'RKS Global Logistics Private Limited', short: 'RKS', job: 'RKS job no.' } : { name: c.legalName, short: c.legalName, job: 'Job no.' })
const dash = (v: string | undefined | null) => (v && v.trim() ? v : '—')

/** A party's name and its lines, inside its own box. */
function PartyText({ name, lines, w }: { name: string; lines: string[]; w: ReturnType<typeof weightOf> }) {
  const st = { fontSize: 8.6, lineHeight: 1.21 }
  return <>
    <FitText bw={halfInner(CW)} style={{ ...w(700), ...st }}>{dash(name)}</FitText>
    {lines.filter((l) => l?.trim()).map((l, i) => <FitText key={i} bw={halfInner(CW)} style={{ ...w(400), ...st, marginTop: 1.6 }}>{l}</FitText>)}
  </>
}
/** Small terms or points in grey, as at the foot of the invoice. */
function Points({ items, w, bw, numbered }: { items: string[]; w: ReturnType<typeof weightOf>; bw: number; numbered?: boolean }) {
  return <>{items.map((t, i) => (
    <View key={i} wrap={false} style={{ flexDirection: 'row', marginBottom: 1.4 }}>
      <Text style={{ width: 9, ...note(w) }}>{numbered ? `${i + 1}.` : '•'}</Text>
      <FitText bw={bw - 9} style={{ flex: 1, ...note(w) }}>{t}</FitText>
    </View>
  ))}</>
}
/** "For <company>" at the right, with who issued the paper at the left. */
function SignOff({ left, say, legal, w }: { left: (string | null)[]; say: string; legal: string; w: ReturnType<typeof weightOf> }) {
  return (
    <View wrap={false} style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 10 }}>
      <View style={{ width: 290 }}>{left.filter((x): x is string => !!x).map((x) => <FitText key={x} bw={290} style={note(w)}>{x}</FitText>)}</View>
      <View style={{ width: 220, alignItems: 'flex-end' }}>
        <FitText bw={220} style={{ ...w(700), fontSize: 8.6, lineHeight: 1.21, textAlign: 'right' }}>{forCompany(legal)}</FitText>
        <Text style={{ ...note(w), textAlign: 'right', marginTop: 1.6 }}>{say}</Text>
      </View>
    </View>
  )
}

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
  const inner = halfInner(CW), pay = c.bankName.split(' ').map((x) => (x.toUpperCase() === 'BANK' ? 'Bank' : x)).join(' ')
  return (
    <Document title={`Cargo Arrival Notice ${p.number}`} author={c.legalName}>
      <Page size="A4" style={{ ...PAGE_PAD, ...w(400), fontSize: 8.6, color: C.ink, lineHeight: 1.21 }}>
        <Letterhead c={c} logo={logo} w={w} />
        <TitleRow w={w} title="CARGO ARRIVAL NOTICE" sub={p.revision_label} party={{ label: 'Consignee', node: <PartyText w={w} name={p.consignee_name} lines={[p.consignee_address, p.consignee_ids]} /> }}
          refs={[['CAN no.', p.number], ['Date of issue', p.issue_date], [firmOf(c).job, p.job_no], ['HBL no.', dash(p.hbl_no)], ['HBL freight terms', dash(p.hbl_terms)]]} />

        <Section title="Arrival" w={w}>
          <Grid w={w} cols={2} cells={[
            { k: 'ETA at port of discharge', v: p.eta_pod, big: true },
            { k: 'Vessel / voyage', v: dash(p.vessel_voyage) },
            { k: 'Free days (detention)', v: dash(p.free_days), hl: true },
            { k: 'IGM no. / date', v: dash(p.igm) },
            { k: p.free_time_est ? 'Free time ends (est.)' : 'Free time ends', v: dash(p.free_time_ends), hl: true },
            { k: 'IGM item no.', v: dash(p.igm_item) },
            { k: 'CFS / terminal', v: dash(p.cfs) },
            { k: 'Empty return yard', v: dash(p.empty_yard) },
          ]} />
        </Section>

        <Section title="Shipment" w={w}>
          <Grid w={w} cols={2} cells={[
            { k: 'Port of loading', v: dash(p.pol) },
            { k: 'Port of discharge', v: dash(p.pod) },
            { k: 'ETD port of loading', v: dash(p.etd_pol) },
            { k: 'Place of delivery', v: dash(p.place_of_delivery) },
            { k: 'MBL no. / shipping line', v: dash(p.mbl_line) },
            { k: 'Shipment type / terms', v: dash(p.shipment_type) },
            { k: 'Shipper', v: dash(p.shipper) },
            { k: 'Notify party', v: dash(p.notify) },
            { k: 'Customs broker (CHA)', v: dash(p.cha) },
          ]} />
        </Section>

        <View style={{ marginTop: 7.8 }}>
          <Table w={w} lay={lay}
            cols={[
              { label: 'Container no.', w: '16%' }, { label: 'Size / type', w: '11%' }, { label: 'Seal no.', w: '10%' }, { label: 'Description of goods', w: '25%' },
              { label: 'Packages', w: '12%', right: true }, { label: 'Gross wt (kg)', w: '13%', right: true }, { label: 'Net wt (kg)', w: '13%', right: true },
            ]}
            rows={p.containers.map((k) => [k.no, k.size, dash(k.seal), k.description, k.packages, k.gross, k.net])}
            total={[p.totals.count, '', '', '', p.totals.packages, p.totals.gross, p.totals.net]} />
        </View>

        <View wrap={false} style={{ flexDirection: 'row', marginTop: 8.3 }}>
          <View style={{ ...boxStyle(), width: (CW - HALF_GAP) / 2 }}>
            <BoxLabel w={w}>TO COLLECT THE DELIVERY ORDER, BRING</BoxLabel>
            <Points w={w} bw={inner} items={bring} />
          </View>
          <View style={{ ...boxStyle(), width: (CW - HALF_GAP) / 2, marginLeft: HALF_GAP }}>
            <BoxLabel w={w}>BANK DETAILS</BoxLabel>
            {([['Beneficiary', c.legalName], ['Bank', pay], ['Account no.', c.bankAccount], ['IFSC / RTGS', c.bankIfsc]] as const).map(([k, v]) => (
              <View key={k} style={{ flexDirection: 'row', marginBottom: 1.6 }}>
                <Text style={{ width: 57.4, ...w(400), color: C.muted }}>{k}</Text>
                <FitText bw={inner - 57.4} style={{ flex: 1, ...w(700), fontSize: 8.6 }}>{dash(v)}</FitText>
              </View>
            ))}
            <FitText bw={inner} style={{ ...note(w), marginTop: 1.4 }}>NEFT, RTGS, IMPS, cheque or demand draft. Quote the CAN no. or HBL no. as the payment reference.</FitText>
          </View>
        </View>

        <Section title="Terms" w={w}><Points w={w} bw={CW} items={terms} numbered /></Section>
        <SignOff w={w} legal={firmOf(c).name} say="Computer-generated notice. No signature required." left={[`Imports desk: ${[c.tel, c.email].filter(Boolean).join('  ·  ')}`, `Issued by ${p.issued_by}, ${p.issued_at}`]} />
        <Footer w={w} left={c.registeredOffice ? `Registered office: ${c.registeredOffice}` : c.legalName} right={p.number} />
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
      <Page size="A4" style={{ ...PAGE_PAD, ...w(400), fontSize: 8.6, color: C.ink, lineHeight: 1.21 }}>
        <Letterhead c={c} logo={logo} w={w} />
        <TitleRow w={w} title={spec.title} sub={spec.subtitle} label="DOCUMENT" refs={spec.refs} />
        {spec.sections.map((sec, i) => (
          <Section key={i} title={sec.title} w={w}>
            {sec.rows && <Grid w={w} cols={2} cells={sec.rows.map(([k, v]) => ({ k: k || ' ', v: v || '—', span: !k || v.length > 60 ? 2 : 1 }))} />}
            {sec.table && (
              <Table w={w} cols={sec.table.cols.map((label, ci) => ({ label, w: label === '#' ? '6%' : `${(sec.table!.cols.includes('#') ? 94 : 100) / (sec.table!.cols.length - (sec.table!.cols.includes('#') ? 1 : 0))}%`, right: ci === sec.table!.cols.length - 1 && /amount|kg|qty/i.test(label) }))} rows={sec.table.rows} />
            )}
          </Section>
        ))}
        <SignOff w={w} legal={c.legalName} say="Computer-generated document. No signature required." left={[]} />
        <Footer w={w} left={`Registered office: ${c.registeredOffice}`} right={number} />
      </Page>
    </Document>
  )
}
