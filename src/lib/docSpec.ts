import { packageLine } from './packageTypes'
import { fmtDate } from './dates'
import { loadContainers, loadParty, nameOf, addressOf, shipmentTypeOf } from './ffDocs'
import type { FfShipment } from './types'
import type { CompanyBlock } from './pdf/templates/docKit'
import type { CanPayload, FcPayload } from './pdf/templates/RksDocuments'

/**
 * One description of a generated document (RKS Phase 7, A12/I10). The PDF layout, the Word file and the "Copy text" action are
 * all built from this, so the five documents cannot drift apart.
 */
export type DocKind = 'CAN' | 'FREIGHT_CERT' | 'DO_REQUEST' | 'JOB_ORDER' | 'HBL_DRAFT'
export const DOC_KINDS: DocKind[] = ['CAN', 'FREIGHT_CERT', 'DO_REQUEST', 'JOB_ORDER', 'HBL_DRAFT']
export const DOC_TITLE: Record<DocKind, string> = {
  CAN: 'Cargo Arrival Notice', FREIGHT_CERT: 'Freight Certificate', DO_REQUEST: 'Delivery Order request', JOB_ORDER: 'Job order', HBL_DRAFT: 'HBL draft',
}
export interface SpecSection { title: string; rows?: [string, string][]; table?: { cols: string[]; rows: string[][] } }
export interface DocSpec { title: string; subtitle: string; refs: [string, string][]; sections: SpecSection[]; company: CompanyBlock; note?: string }

/** A field of the three newer documents. `orig` is what the booking said; a value that differs is shown as "changed from booking". */
export interface GenField { k: string; v: string; orig: string; wide?: boolean }
export interface GenContainer { no: string; size: string; seal: string }
export interface GenBody { fields: GenField[]; containers: GenContainer[]; notes: string; addressed_to?: string }
export interface GenPayload extends GenBody {
  kind: DocKind; number: string; issue_date: string; job_no: string; issued_by: string; issued_at: string; revision: number; revision_label: string; company: CompanyBlock
}

const f = (k: string, v: string | null | undefined, wide = false): GenField => ({ k, v: v ?? '', orig: v ?? '', wide })
const d = (v: string | null | undefined) => (v ? fmtDate(v) : '')

/** The starting values of a Delivery Order request, a Job order or an HBL draft, taken from the booking. */
export async function buildGenericBody(kind: 'DO_REQUEST' | 'JOB_ORDER' | 'HBL_DRAFT', s: FfShipment): Promise<GenBody> {
  const [shipper, consignee, cons] = await Promise.all([loadParty(s.shipperPartyId), loadParty(s.consigneePartyId ?? s.bookingPartyId), s.dbId ? loadContainers(s.dbId) : Promise.resolve([])])
  const containers = cons.map((c) => ({ no: c.container_no ?? '', size: c.size_type ?? '', seal: c.seal_no ?? '' }))
  const vv = [s.vesselName, s.voyageNo].filter(Boolean).join(' / ')
  const terms = s.hblFreightTerms || s.mblFreightTerms || ''
  if (kind === 'DO_REQUEST') {
    return {
      addressed_to: s.lineName ?? '',
      fields: [
        f('To (shipping line)', s.lineName), f('Consignee', nameOf(consignee, s.consignee || s.customerName), true), f('Consignee address', addressOf(consignee), true),
        f('Notify party', s.notifyParty), f('MBL no.', s.mblNo), f('HBL no.', s.hblNo), f('Vessel / voyage', vv), f('Port of loading', s.portOfLoading || s.origin),
        f('Port of discharge', s.destination), f('ETA at port of discharge', d(s.podEta)), f('Freight terms', terms), f('CFS / terminal', s.terminal),
        f('Release type', ''),
      ],
      containers, notes: 'Please release the Delivery Order for the above shipment against the original Bill of Lading / surrender.',
    }
  }
  if (kind === 'JOB_ORDER') {
    return {
      fields: [
        f('Booking', s.ref), f('Type', s.bookingType ? `${s.bookingType} · ${shipmentTypeOf(s.mode)}` : shipmentTypeOf(s.mode)), f('Customer', s.customerName),
        f('Shipper', nameOf(shipper, s.shipper)), f('Consignee', nameOf(consignee, s.consignee)), f('Agent', s.agentName), f('Shipping line', s.lineName),
        f('Line booking no.', s.lineBookingNo), f('Port of loading', s.portOfLoading || s.origin), f('Port of discharge', s.destination),
        f('ETD', d(s.polEtd)), f('ETA', d(s.podEta)), f('Commodity', s.commodity, true), f('Packages', packageLine(s.packages, s.packageType)),
        f('Gross weight (kg)', s.grossWeightKg), f('Incoterm', s.incoterm), f('Empty pickup yard', s.emptyContainerYardOrigin), f('Special handling', s.specialHandling),
      ],
      containers, notes: 'Internal instruction to Operations. Not for the customer or the portal.',
    }
  }
  return {
    fields: [
      f('Shipper', nameOf(shipper, s.shipper), true), f('Shipper address', addressOf(shipper), true), f('Consignee', nameOf(consignee, s.consignee || s.customerName), true),
      f('Consignee address', addressOf(consignee), true), f('Notify party', s.notifyParty, true), f('HBL no.', s.hblNo), f('Vessel / voyage', vv),
      f('Port of loading', s.portOfLoading || s.origin), f('Port of discharge', s.destination), f('Place of delivery', s.destination),
      f('Description of goods', s.commodity, true), f('Packages', packageLine(s.packages, s.packageType)), f('Gross weight (kg)', s.grossWeightKg),
      f('Net weight (kg)', s.netWeightKg != null ? String(s.netWeightKg) : ''), f('Freight terms', terms),
    ],
    containers, notes: 'Draft for the shipper to check. Not a negotiable document.',
  }
}

/** Fields whose value now differs from what the booking said. */
export const changedFields = (b: GenBody) => b.fields.filter((x) => x.v.trim() !== x.orig.trim())

// ── specs ─────────────────────────────────────────────────────────────────────────────────────────
const dash = (v: string | null | undefined) => (v && String(v).trim() ? String(v) : '—')

export function specOfGeneric(p: GenPayload): DocSpec {
  const subtitle: Record<string, string> = { DO_REQUEST: 'Request to the shipping line for a Delivery Order', JOB_ORDER: 'Internal job instruction', HBL_DRAFT: 'House bill of lading, draft for checking' }
  return {
    title: DOC_TITLE[p.kind].toUpperCase(), subtitle: subtitle[p.kind] ?? '', company: p.company,
    refs: [['Reference no.', p.number], ['Date of issue', p.issue_date], ['RKS job no.', p.job_no], ['Version', p.revision_label]],
    sections: [
      { title: 'Details', rows: p.fields.filter((x) => x.v.trim() !== '').map((x) => [x.k, x.v] as [string, string]) },
      ...(p.containers.length ? [{ title: `Containers (${p.containers.length})`, table: { cols: ['#', 'Container no.', 'Size / type', 'Seal'], rows: p.containers.map((c, i) => [String(i + 1), c.no, c.size, c.seal]) } }] : []),
      ...(p.notes.trim() ? [{ title: 'Notes', rows: [['', p.notes] as [string, string]] }] : []),
    ],
  }
}

export function specOfCan(p: CanPayload): DocSpec {
  return {
    title: 'CARGO ARRIVAL NOTICE', subtitle: 'Notice of arrival of cargo', company: p.company,
    refs: [['Notice no.', p.number], ['Date of issue', p.issue_date], ['RKS job no.', p.job_no], ['Version', p.revision_label]],
    sections: [
      { title: 'Consignee', rows: [['Consignee', p.consignee_name], ['Address', p.consignee_address], ['IEC / GSTIN', p.consignee_ids], ['Notify party', p.notify], ['Shipper', p.shipper], ['Customs broker (CHA)', p.cha]] },
      { title: 'Vessel and schedule', rows: [['Vessel / voyage', p.vessel_voyage], ['ETA at port of discharge', p.eta_pod], ['IGM no. / date', p.igm], ['IGM item no.', p.igm_item], ['Free days', p.free_days], [p.free_time_est ? 'Free time ends (est.)' : 'Free time ends', p.free_time_ends]] },
      { title: 'Routing', rows: [['Port of loading', p.pol], ['ETD', p.etd_pol], ['Port of discharge', p.pod], ['Place of delivery', p.place_of_delivery], ['CFS / terminal', p.cfs], ['Empty return yard', p.empty_yard]] },
      { title: 'Bill of lading', rows: [['HBL no.', p.hbl_no], ['MBL no. / line', p.mbl_line], ['Shipment type', p.shipment_type], ['HBL freight terms', p.hbl_terms]] },
      { title: `Containers (${p.containers.length})`, table: { cols: ['Container no.', 'Size', 'Seal', 'Description', 'Packages', 'Gross kg', 'Net kg'], rows: p.containers.map((c) => [c.no, c.size, c.seal, c.description, c.packages, c.gross, c.net]) } },
    ],
  }
}

export function specOfFc(p: FcPayload): DocSpec {
  return {
    title: 'FREIGHT CERTIFICATE', subtitle: 'Issued for customs assessment and documentary purposes', company: p.company,
    refs: [['Certificate no.', p.number], ['Date of issue', p.issue_date], ['RKS job no.', p.job_no], ['Version', p.revision_label]],
    sections: [
      { title: 'Parties', rows: [['Shipper', p.shipper_name], ['Shipper address', p.shipper_address], ['Consignee', p.consignee_name], ['Consignee address', p.consignee_address]] },
      { title: 'Shipment', rows: [['Bill of lading no.', p.bl_no], ['B/L date (shipped on board)', p.bl_date], ['Vessel / voyage', p.vessel_voyage], ['Port of loading', p.pol], ['Port of discharge', p.pod], ['Description of goods', p.goods]] },
      { title: `Containers (${p.containers_heading})`, table: { cols: ['#', 'Container no.', 'Size'], rows: p.containers.map((c, i) => [String(i + 1), c.no, c.size]) } },
      { title: 'Freight', table: { cols: ['Description', 'Basis', 'Cur.', 'Rate per container'], rows: p.freight.map((r) => [r.description, r.basis, r.currency, r.rate]) } },
      { title: 'Terms', rows: [['Freight terms', p.terms], ...(p.words ? [['In words', p.words] as [string, string]] : [])] },
    ],
  }
}

/** Plain text for the clipboard ("Copy text"). */
export function specToText(s: DocSpec): string {
  const out: string[] = [s.title, ...s.refs.map(([k, v]) => `${k}: ${v}`), '']
  for (const sec of s.sections) {
    out.push(sec.title.toUpperCase())
    for (const [k, v] of sec.rows ?? []) out.push(k ? `${k}: ${dash(v)}` : v)
    if (sec.table) { out.push(sec.table.cols.join(' | ')); for (const r of sec.table.rows) out.push(r.join(' | ')) }
    out.push('')
  }
  return out.join('\n').trim()
}

/** A Word file (.docx) with the same content as the PDF. */
export async function specToDocx(s: DocSpec): Promise<Blob> {
  const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, AlignmentType, BorderStyle } = await import('docx')
  const c = s.company
  const centred = (text: string, o: { bold?: boolean; size?: number; color?: string } = {}) =>
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text, bold: o.bold, size: o.size ?? 18, color: o.color })] })
  const border = { style: BorderStyle.SINGLE, size: 4, color: 'C9D3E3' }
  const borders = { top: border, bottom: border, left: border, right: border }
  const cell = (text: string, bold = false, w?: number) => new TableCell({ borders, width: w ? { size: w, type: WidthType.PERCENTAGE } : undefined, children: [new Paragraph({ children: [new TextRun({ text, bold, size: 18 })] })] })
  const children: (InstanceType<typeof Paragraph> | InstanceType<typeof Table>)[] = [
    centred(c.legalName, { bold: true, size: 26, color: '12305F' }),
    centred(c.addressLine, { size: 16, color: '5D6B82' }),
    centred([c.tel, c.email, c.website].filter(Boolean).join(' · '), { size: 16, color: '5D6B82' }),
    centred([`GSTIN ${c.gstin}`, `PAN ${c.pan}`, `CIN ${c.cin}`].join(' · '), { size: 16, color: '5D6B82' }),
    new Paragraph({ spacing: { before: 200 }, children: [new TextRun({ text: s.title, bold: true, size: 32, color: '1847A8' })] }),
    new Paragraph({ children: [new TextRun({ text: s.subtitle, size: 16, color: '5D6B82' })] }),
    new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: s.refs.map(([k, v]) => new TableRow({ children: [cell(k, false, 35), cell(v, true, 65)] })) }),
  ]
  for (const sec of s.sections) {
    children.push(new Paragraph({ spacing: { before: 240, after: 80 }, children: [new TextRun({ text: sec.title.toUpperCase(), bold: true, size: 18, color: '12305F' })] }))
    if (sec.rows) children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: sec.rows.map(([k, v]) => new TableRow({ children: k ? [cell(k, false, 35), cell(dash(v), true, 65)] : [cell(v, false, 100)] })) }))
    if (sec.table) children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: [new TableRow({ children: sec.table.cols.map((x) => cell(x, true)) }), ...sec.table.rows.map((r) => new TableRow({ children: r.map((x) => cell(x)) }))] }))
  }
  children.push(new Paragraph({ spacing: { before: 300 }, children: [new TextRun({ text: s.note ?? 'This is a computer-generated document and does not require a signature.', size: 14, color: '5D6B82' })] }))
  children.push(new Paragraph({ children: [new TextRun({ text: [`Registered office: ${c.registeredOffice}`, c.bankName ? `Bank: ${c.bankName}, A/c ${c.bankAccount}, IFSC ${c.bankIfsc}` : ''].filter(Boolean).join(' · '), size: 14, color: '5D6B82' })] }))
  const doc = new Document({ creator: c.legalName, title: s.title, sections: [{ children }] })
  return Packer.toBlob(doc)
}
