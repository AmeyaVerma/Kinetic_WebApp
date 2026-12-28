import { Document, Page, Text, View, pdf, type DocumentProps } from '@react-pdf/renderer'
import type { ReactElement, ReactNode } from 'react'
import type { Fonts } from '../templates/InvoiceDocument'
import type { DocParty, OpDocSnapshot } from '../opDocSnapshot'
import { packageLine } from '../../packageTypes'
import { fmtWeightTotal } from '../format'
import { CRO_CC_POINTS, CRO_DETENTION_TARIFF } from '../strings/cro'
import { KL_CAN, KL_CRO, KL_DO, KL_OFFLOADING, KL_ONBOARD } from '../strings/klDocs'
import { fewestPagesOf } from '../pageFit'
import { FitText } from '../components/FitText'
import {
  CW, Ctx, HELV, K, KlFooter, KlGrid, KlLetterhead, KlList, KlNote, KlSection, KlSignOff, KlTable, KlTitle, KlWatermark, LayCtx, PAGE_STYLE,
  PartyLines, cellInner, ddmmyyyy, useKl, withHeadings, type Cell, type Dn, type KlCompany, type TableLayout,
} from './klKit'

/**
 * The Kinetic Line operational documents in the revised format (17 Dec 2026): Container Release Order, Onboard
 * confirmation, Cargo Arrival Notice, Delivery Order and Off-loading letter. Same content as Kinetic's blank formats,
 * laid out like the RKS documents. Every value comes from the snapshot (the booking and the masters it points at);
 * a document never holds its own copy of a value.
 *
 * Short content fits on one page. Long content (40 or more containers, long names and addresses) runs onto more pages
 * with the table head repeated and "Page X of Y" in the footer; `klOpDocBlob` renders the normal and the tighter
 * spacing and keeps the one with fewer pages.
 */

export interface OpDocProps { snapshot: OpDocSnapshot; f?: Fonts; dn?: Dn; lay?: TableLayout; watermark?: string | null }

const join = (...v: (string | null | undefined)[]) => v.filter((x) => x && x.trim()).join(' / ')
const num = (v: string) => { const n = Number(String(v ?? '').replace(/,/g, '')); return Number.isFinite(n) ? n : 0 }

export function klCompanyOf(s: OpDocSnapshot): KlCompany {
  const c = s.company
  return { legalName: c.legalName, address: c.corporateAddress, tel: c.tel, email: c.email, website: c.website, gstin: c.gstin ?? null, pan: c.pan ?? null, cin: c.cin ?? null, logoSrc: c.logoSrc ?? null }
}
const partyLines = (p: DocParty) => [p.address, p.gstin && `GSTIN ${p.gstin}`, p.iec && `IEC ${p.iec}`, p.trn && `TRN ${p.trn}`, [p.contactName, p.phone, p.email].filter(Boolean).join(' · ')]
const footLeft = (s: OpDocSnapshot) => (s.company.gstAddress ? `GST address: ${s.company.gstAddress}` : s.company.legalName)

function Shell({ s, f, dn, lay, watermark, title, sub, refs, children }: { s: OpDocSnapshot; f: Fonts; dn: Dn; lay?: TableLayout; watermark?: string | null; title: string; sub: string; refs: [string, string][]; children: ReactNode }) {
  const co = klCompanyOf(s)
  return (
    <Document title={`${s.bookingRef} ${title.charAt(0)}${title.slice(1).toLowerCase()}`} author={co.legalName}>
      <Ctx.Provider value={{ f, dn }}>
        <LayCtx.Provider value={lay}>
          <Page size="A4" style={PAGE_STYLE(f, dn)}>
            {watermark ? <KlWatermark word={watermark} f={f} /> : null}
            <KlLetterhead co={co} />
            <KlTitle title={title} sub={sub} refs={refs} />
            {children}
            <KlFooter left={footLeft(s)} docNo={refs[0]?.[1] || s.bookingRef} />
          </Page>
        </LayCtx.Provider>
      </Ctx.Provider>
    </Document>
  )
}

function Para({ children, bold = false, top }: { children: ReactNode; bold?: boolean; top?: number }) {
  const { w, s } = useKl()
  return <FitText bw={CW} style={{ ...w(bold ? 700 : 400), fontSize: s.body, marginTop: top ?? 2.5 }}>{children}</FitText>
}

/** Small numbered terms in two columns (the CRO's standing terms). */
function TwoColTerms({ items }: { items: string[] }) {
  const { w, dn } = useKl()
  const fs = dn ? 5.25 : 5.9
  const half = Math.ceil(items.length / 2)
  const colW = (CW - 12) / 2
  const col = (list: string[], from: number) => (
    <View style={{ width: colW }}>
      {list.map((t, i) => (
        <View key={i} wrap={false} style={{ flexDirection: 'row', marginBottom: dn ? 0.3 : 1.1 }}>
          <Text style={{ ...w(400), fontSize: fs, width: 10, color: K.muted, lineHeight: dn ? 1.18 : 1.25 }}>{from + i + 1}.</Text>
          <FitText bw={colW - 10} style={{ ...w(400), fontSize: fs, flex: 1, lineHeight: dn ? 1.18 : 1.25 }}>{t}</FitText>
        </View>
      ))}
    </View>
  )
  return <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>{col(items.slice(0, half), 0)}{col(items.slice(half), half)}</View>
}

/** The containers of a document: number, size/type, seal, packages, gross weight, with the total under them. */
function containerTable(s: OpDocSnapshot, id: string) {
  const rows = s.containers
  const gross = rows.reduce((a, r) => a + num(r.grossWeight), 0)
  const pk = rows.reduce((a, r) => a + num(r.packages), 0)
  return (
    <KlTable id={id}
      cols={[{ label: '#', w: 0.05 }, { label: 'Container no.', w: 0.2 }, { label: 'Size / type', w: 0.14 }, { label: 'Seal no.', w: 0.19 }, { label: 'Packages', w: 0.13, right: true }, { label: 'Net wt (kg)', w: 0.145, right: true }, { label: 'Gross wt (kg)', w: 0.145, right: true }]}
      rows={rows.map((r, i) => [String(i + 1), r.containerNo, [r.size, r.type].filter(Boolean).join(' '), r.sealNo, r.packages, fmtWeightTotal(r.netWeight), fmtWeightTotal(r.grossWeight)])}
      total={rows.length ? [`Total: ${rows.length} container${rows.length === 1 ? '' : 's'}`, '', '', '', pk ? String(pk) : '', fmtWeightTotal(rows.reduce((a, r) => a + num(r.netWeight), 0) || null), gross ? fmtWeightTotal(gross) : ''] : undefined}
    />
  )
}
const noBoxes = 'No container numbers on the booking yet.'

/* ── Container Release Order ─────────────────────────────────────────── */

export function KlCroDocument({ snapshot: s, f = HELV, dn = 0, lay, watermark }: OpDocProps) {
  const T = CRO_DETENTION_TARIFF
  const terms = CRO_CC_POINTS.map((t) => (/^VALIDITY:/i.test(t) ? KL_CRO.validity : t))
  const group = s.equipmentGroup.replace(/^(\d+)X(?=\d)/i, '$1 x ')
  const depotLines = [s.depotAddress.replace(/\n/g, ', '), s.depotAttn && `Attn: ${s.depotAttn}`, [s.depotPhone, s.depotEmail].filter(Boolean).join(' · ')]
  return (
    <Shell s={s} f={f} dn={dn} lay={lay} watermark={watermark} title={KL_CRO.title} sub={KL_CRO.sub}
      refs={[...(s.croNo ? [['CRO no.', (s.croVersion ?? 1) > 1 ? `${s.croNo} (version ${s.croVersion})` : s.croNo] as [string, string]] : []), ['Booking no.', s.bookingRef], ['Equipment', group], ['Date', ddmmyyyy(s.date)], ['Valid till', ddmmyyyy(s.validTill)]]}>
      <KlSection title="Release">
        <KlGrid cols={2} cells={[
          { k: 'To (empty depot)', node: <PartyLines name={s.depotName} lines={depotLines} bw={cellInner(2)} /> },
          { k: 'Release to shipper', node: <PartyLines name={s.shipper.name} lines={[...partyLines(s.shipper), s.releasedTo && `Transporter: ${s.releasedTo}`]} bw={cellInner(2)} /> },
        ]} />
        <Para top={4}>{KL_CRO.deliver(s.shipper.name, group, s.pod, s.commodity)}</Para>
      </KlSection>
      <KlSection title="Vessel and routing">
        <KlGrid cols={4} cells={[
          { k: 'Vessel / voyage', v: join(s.vessel, s.voyage), span: 2 }, { k: 'Principal', v: s.principal, span: 2 },
          { k: 'Terminal', v: s.terminal }, { k: 'ETD', v: ddmmyyyy(s.etd) }, { k: 'ETA', v: ddmmyyyy(s.eta) }, { k: 'Free days to gate-in', v: s.freeDays, hl: true },
          { k: 'Gate open', v: ddmmyyyy(s.gateOpen) }, { k: 'Gate cut-off', v: ddmmyyyy(s.gateCutOff), hl: true }, { k: 'Port of receipt', v: s.portOfReceipt }, { k: 'Port of loading', v: s.pol },
          { k: 'Port of discharge', v: s.pod }, { k: 'Final destination', v: s.finalDestination }, { k: 'Commodity', v: s.commodity, span: s.setTemp ? 1 : 2 }, ...(s.setTemp ? [{ k: 'Set temperature', v: s.setTemp, hl: true }] : []),
        ]} />
      </KlSection>
      <KlSection title="Instructions">
        <KlList items={[KL_CRO.clean(s.commodity), KL_CRO.confirm, ...s.instructions]} />
      </KlSection>
      <View wrap={false}>
        <KlSection title="Surveyor">
          <KlGrid cols={3} cells={[{ k: 'Name', v: s.surveyorName }, { k: 'Address', v: s.surveyorAddress }, { k: 'Phone', v: s.surveyorPhone }]} />
        </KlSection>
      </View>
      <View wrap={false}>
        <KlSection title={KL_CRO.tariffHeading}>
          <Para top={0}>{`${KL_CRO.freeDaysNote(s.freeDays, s.freeDaysPort, s.pol)} ${KL_CRO.specialNote}`}</Para>
          <View style={{ marginTop: 2.5 }}>
            <KlTable id="tariff"
              cols={KL_CRO.tariffCols.map((label, i) => ({ label, w: 0.2, right: i > 0 }))}
              rows={T.standard.rows.map((r, i) => [r.period, String(r.c20), String(r.c40), String(T.special.rows[i]?.c20 ?? ''), String(T.special.rows[i]?.c40 ?? '')])}
            />
          </View>
        </KlSection>
      </View>
      <KlSection title={KL_CRO.ccHeading}>
        <TwoColTerms items={terms} />
      </KlSection>
      <KlSignOff legalName={s.company.legalName} signed right="As agent. Authorised signatory" />
    </Shell>
  )
}

/* ── Onboard confirmation ────────────────────────────────────────────── */

export function KlOnboardDocument({ snapshot: s, f = HELV, dn = 0, lay, watermark }: OpDocProps) {
  return (
    <Shell s={s} f={f} dn={dn} lay={lay} watermark={watermark} title={KL_ONBOARD.title} sub={KL_ONBOARD.sub}
      refs={[['Booking no.', s.bookingRef], ['Date', ddmmyyyy(s.date)], ['HBL no.', s.hblNo], ['Shipped on board', ddmmyyyy(s.sob)]]}>
      <KlSection title="Parties">
        <KlGrid cols={2} cells={[
          { k: 'Shipper', node: <PartyLines name={s.shipper.name} lines={partyLines(s.shipper)} bw={cellInner(2)} /> },
          { k: 'Consignee', node: <PartyLines name={s.consignee.name} lines={partyLines(s.consignee)} bw={cellInner(2)} /> },
        ]} />
      </KlSection>
      <KlSection title="Shipment">
        <KlGrid cols={4} cells={[
          { k: 'Vessel / voyage', v: join(s.vessel, s.voyage), span: 2 }, { k: 'Shipped on board', v: ddmmyyyy(s.sob), hl: true, big: true }, { k: 'Customer reference', v: s.customerReference },
          { k: 'Port of loading', v: s.pol }, { k: 'Port of discharge', v: s.pod }, { k: 'ETA at port of discharge', v: ddmmyyyy(s.eta) }, { k: 'Free days at destination', v: s.freeDays },
          { k: 'HBL no. / date', v: join(s.hblNo, ddmmyyyy(s.hblDate)) }, { k: 'Shipping line', v: s.shippingLine }, { k: 'Shipping bill no. / date', v: join(s.sbNumber, ddmmyyyy(s.sbDate)) }, { k: 'CFS', v: s.cfs },
          { k: 'Shipment terms', v: s.shipmentTerms }, { k: 'Packages', v: packageLine(s.packages, s.packageType) }, { k: 'Net wt (kg)', v: s.netWeightKgs }, { k: 'Gross wt (kg)', v: s.grossWeightKgs },
          { k: 'Product description', v: s.commodity, span: 4 },
        ]} />
      </KlSection>
      <KlSection title="Containers">
        {s.containers.length ? containerTable(s, 'onb') : <Para top={0}>{noBoxes}</Para>}
      </KlSection>
      <KlNote>{KL_ONBOARD.transhipment}</KlNote>
      <KlSignOff legalName={s.company.legalName} signed={false} left={s.printedBy ? `Printed by ${s.printedBy}` : undefined} />
    </Shell>
  )
}

/* ── Cargo Arrival Notice ────────────────────────────────────────────── */

export function KlCanDocument({ snapshot: s, f = HELV, dn = 0, lay, watermark }: OpDocProps) {
  return (
    <Shell s={s} f={f} dn={dn} lay={lay} watermark={watermark} title={KL_CAN.title} sub={KL_CAN.sub}
      refs={[['Booking no.', s.bookingRef], ['Date', ddmmyyyy(s.date)], ['B/L no.', s.hblNo], ['ETA', ddmmyyyy(s.eta)]]}>
      <KlSection title="Parties">
        <KlGrid cols={2} cells={[
          { k: 'Consignee', node: <PartyLines name={s.consignee.name} lines={partyLines(s.consignee)} bw={cellInner(2)} /> },
          { k: 'Shipper', node: <PartyLines name={s.shipper.name} lines={[s.shipper.address]} bw={cellInner(2)} /> },
        ]} />
      </KlSection>
      <KlSection title="Arrival">
        <KlGrid cols={4} cells={[
          { k: 'ETA at port of discharge', v: ddmmyyyy(s.eta), hl: true, big: true }, { k: 'Vessel / voyage', v: join(s.vessel, s.voyage) }, { k: 'IGM no. / date', v: join(s.igmNo, ddmmyyyy(s.igmDate)) }, { k: 'Item no.', v: s.itemNumber },
          { k: 'Free days (detention)', v: s.freeDays, hl: true }, { k: 'CFS', v: s.cfs }, { k: 'Shipping line', v: s.shippingLine }, { k: 'Customer reference', v: s.customerReference },
        ]} />
      </KlSection>
      <KlSection title="Routing and cargo">
        <KlGrid cols={4} cells={[
          { k: 'Port of loading / ETD', v: join(s.pol, ddmmyyyy(s.etd)) }, { k: 'Port of discharge', v: s.pod }, { k: 'Shipment type', v: s.shipmentType }, { k: 'Shipment terms', v: s.shipmentTerms },
          { k: 'Containers', v: s.containers.length ? String(s.containers.length) : '' }, { k: 'Packages', v: packageLine(s.packages, s.packageType) }, { k: 'Net wt (kg)', v: s.netWeightKgs }, { k: 'Gross wt (kg)', v: s.grossWeightKgs },
          { k: 'Product description', v: s.commodity, span: 4 },
        ]} />
      </KlSection>
      <KlSection title="Containers">
        {s.containers.length ? containerTable(s, 'can') : <Para top={0}>{noBoxes}</Para>}
      </KlSection>
      <View wrap={false}>
        <KlSection title="Terms">
          <KlList numbered items={KL_CAN.terms(s.company.legalName)} />
        </KlSection>
      </View>
      <KlSignOff legalName={s.company.legalName} signed={false} right={KL_CAN.noSignature} left={[s.company.tel, s.company.email].filter(Boolean).join(' · ') ? `Imports desk: ${[s.company.tel, s.company.email].filter(Boolean).join(' · ')}` : undefined} />
    </Shell>
  )
}

/* ── Delivery Order ──────────────────────────────────────────────────── */

export function KlDeliveryOrderDocument({ snapshot: s, f = HELV, dn = 0, lay, watermark }: OpDocProps) {
  const rows = s.containers
  return (
    <Shell s={s} f={f} dn={dn} lay={lay} watermark={watermark} title={KL_DO.title} sub={KL_DO.sub}
      refs={[['DO no.', s.doNumber], ['Date', ddmmyyyy(s.date)], ['Booking no.', s.bookingRef], ['Valid up to', ddmmyyyy(s.validUpto)]]}>
      <KlSection title="To">
        <KlGrid cols={2} cells={[
          { k: 'To', v: s.doTo },
          { k: 'CHA', v: s.chaName },
          { k: 'Consignee', node: <PartyLines name={s.consignee.name} lines={[s.consignee.address, s.consignee.gstin && `GSTIN ${s.consignee.gstin}`, s.consignee.iec && `IEC ${s.consignee.iec}`]} bw={cellInner(1)} />, span: 2 },
        ]} />
        <Para top={4}>{KL_DO.deliver(s.chaName, s.consignee.name)}</Para>
      </KlSection>
      <KlSection title="Arrival">
        <KlGrid cols={4} cells={[
          { k: 'Vessel / voyage', v: join(s.vessel, s.voyage), span: 2 }, { k: 'Arrival date', v: ddmmyyyy(s.arrivalDate) }, { k: 'Valid up to', v: ddmmyyyy(s.validUpto), hl: true, big: true },
          { k: 'IGM no. / date', v: join(s.igmNo, ddmmyyyy(s.igmDate)) }, { k: 'Item no.', v: s.itemNumber }, { k: 'Port of loading', v: s.pol }, { k: 'Port of discharge', v: s.pod },
          { k: 'Final destination', v: s.finalDestination }, { k: 'Destuffing type', v: s.destuffingType }, { k: 'Place of survey', v: s.placeOfSurvey }, { k: 'Shipment type', v: s.shipmentType },
        ]} />
      </KlSection>
      <KlSection title="Cargo">
        <KlGrid cols={4} cells={[
          { k: 'B/L no.', v: s.hblNo }, { k: 'B/L date', v: ddmmyyyy(s.hblDate) }, { k: 'Packages', v: packageLine(s.packages, s.packageType) }, { k: 'Gross wt (kg)', v: s.grossWeightKgs },
          { k: 'Description', v: s.commodity, span: 4 },
        ]} />
      </KlSection>
      <KlSection title="Containers">
        {rows.length ? (
          <KlTable id="do"
            cols={[{ label: '#', w: 0.05 }, { label: 'Container no.', w: 0.21 }, { label: 'Size / type', w: 0.14 }, { label: 'Seal no.', w: 0.2 }, { label: 'Packages', w: 0.12, right: true }, { label: 'Gross wt (kg)', w: 0.16, right: true }, { label: 'Status', w: 0.12 }]}
            rows={rows.map((r, i) => [String(i + 1), r.containerNo, [r.size, r.type].filter(Boolean).join(' '), r.sealNo, r.packages, fmtWeightTotal(r.grossWeight), r.status])}
            total={[`Total: ${rows.length} container${rows.length === 1 ? '' : 's'}`, '', '', '', String(rows.reduce((a, r) => a + num(r.packages), 0) || ''), fmtWeightTotal(rows.reduce((a, r) => a + num(r.grossWeight), 0) || null), '']}
          />
        ) : <Para top={0}>{noBoxes}</Para>}
      </KlSection>
      <View wrap={false}>
        <KlNote bold>{KL_DO.validUpto(ddmmyyyy(s.validUpto))}</KlNote>
        <KlSection title="Terms and conditions">
          <KlList numbered items={[KL_DO.issuedAgainst, KL_DO.eir, KL_DO.returnEmpty(s.returnDepot), KL_DO.damage, KL_DO.totalLoss]} />
        </KlSection>
        <KlSignOff legalName={s.company.legalName} signed />
      </View>
    </Shell>
  )
}

/* ── Off-loading letter ──────────────────────────────────────────────── */

export function KlOffLoadingDocument({ snapshot: s, f = HELV, dn = 0, lay, watermark }: OpDocProps) {
  const rows = s.containers
  const to: Cell = { k: 'To (empty depot)', node: <PartyLines name={s.depotName} lines={[s.depotAddress.replace(/\n/g, ', '), s.depotAttn && `Attn: ${s.depotAttn}`]} bw={cellInner(2)} /> }
  return (
    <Shell s={s} f={f} dn={dn} lay={lay} watermark={watermark} title={KL_OFFLOADING.title} sub={KL_OFFLOADING.sub}
      refs={[['Job no.', s.bookingRef], ['Date', ddmmyyyy(s.date)], ['D/O type', s.doType], ['Containers', rows.length ? String(rows.length) : '']]}>
      <KlSection title="Depot and shipment">
        <KlGrid cols={4} cells={[
          { ...to, span: 2 }, { k: 'Principal', v: s.principal, span: 2 },
          { k: 'MBL no.', v: s.mblNo }, { k: 'HBL no.', v: s.hblNo }, { k: 'CHA', v: s.chaName }, { k: 'Consignee', v: s.consignee.name },
          { k: 'Product', v: s.commodity, span: 4 },
        ]} />
        <Para top={4}>{KL_OFFLOADING.accept}</Para>
      </KlSection>
      <KlSection title="Containers">
        {rows.length ? (
          <KlTable id="off"
            cols={[{ label: '#', w: 0.07 }, { label: 'Container no.', w: 0.33 }, { label: 'Size / type', w: 0.25 }, { label: 'Accept up to', w: 0.35 }]}
            rows={rows.map((r, i) => [String(i + 1), r.containerNo, [r.size, r.type].filter(Boolean).join(' '), ddmmyyyy(r.acceptUpto)])}
            total={[`Total: ${rows.length} container${rows.length === 1 ? '' : 's'}`, '', '', '']}
          />
        ) : <Para top={0}>{noBoxes}</Para>}
      </KlSection>
      <KlNote>{KL_OFFLOADING.damaged}</KlNote>
      <KlSignOff legalName={s.company.legalName} signed />
    </Shell>
  )
}

/** The revised document for a snapshot, at a density. */
export function klOpDocElement(s: OpDocSnapshot, f: Fonts = HELV, dn: Dn = 0, lay?: TableLayout, watermark?: string | null): ReactElement<DocumentProps> {
  const p = { snapshot: s, f, dn, lay, watermark }
  switch (s.docType) {
    case 'cro': return <KlCroDocument {...p} />
    case 'onboard': return <KlOnboardDocument {...p} />
    case 'can': return <KlCanDocument {...p} />
    case 'do': return <KlDeliveryOrderDocument {...p} />
    case 'offloading': return <KlOffLoadingDocument {...p} />
  }
}

/**
 * The PDF of an operational document on the fewest pages: the normal spacing first, then the tighter one, each laid
 * out with the table head repeated on every page; the tighter one is kept only when it takes fewer pages.
 */
export async function klOpDocBlob(s: OpDocSnapshot, f: Fonts = HELV, watermark?: string | null): Promise<Blob> {
  const render = (dn: Dn) => () => withHeadings((lay) => pdf(klOpDocElement(s, f, dn, lay, watermark)).toBlob())
  return (await fewestPagesOf([render(0), render(1)])).blob
}
