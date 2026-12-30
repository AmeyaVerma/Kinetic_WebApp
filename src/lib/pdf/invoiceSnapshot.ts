import { loadPrintIdentity } from '../identity'
import { containerBreakdown, groupTypes, TYPE_NOT_SET, type ContainerSource } from '../containerLabel'
import { supabase } from '../supabaseClient'
import { summaryByRate, type EditorLine, type TaxType } from '../invoiceCalc'
import { fmtDate } from '../dates'
import { approvalStates } from '../invoiceApprovalStates'
import { itemCase } from '../itemCase'

/**
 * Everything the invoice PDF prints, read from the saved invoice and Company settings (REQ-173). Nothing is typed on
 * the PDF: the numbers are the ones the database calculated and locked, and bank details come only from settings.
 */
export interface InvoiceSnapshot {
  title: 'TAX INVOICE' | 'PROFORMA INVOICE' | 'CREDIT NOTE' | 'DEBIT NOTE'
  proforma: boolean
  company: { legalName: string; addressLines: string[]; gstin: string | null; pan: string | null; logoUrl: string | null; bank: { beneficiary: string; bank: string; account: string; ifsc: string }; terms: string[] }
  billTo: { name: string; address: string; gstin: string | null; state: string | null; stateCode: string | null }
  details: { number: string; date: string; placeOfSupply: string; booking: string; against: string | null; customerPo?: string | null }
  shipment: { mode: string; origin: string; containers: string; blAwb: string; destination: string; vesselVoyage: string }
  taxType: TaxType
  currency: string
  exchangeRate: number | null
  /** the rate this invoice in another currency turned its rupee lines at (28 Dec) */ invoiceRate?: number | null
  /** RKS (C8): money per line currency, e.g. "USD 1,200.00 + INR 8,500.00"; null when every line is in the invoice currency or the invoice is a Kinetic one. */
  byCurrency: string | null
  lut: string | null
  lines: { n: number; name: string; narration: string | null; original: string | null; sac: string; qty: number; uom: string; rate: number; /** the line's own currency, rate in it and exchange rate (RKS lines can differ from the invoice currency) */ cur: string; fcRate: number; fx: number; /** taken off this line, in the invoice currency, and its % when it was typed as one */ discount: number; discountPct: number | null; taxable: number; gstRate: number; igst: number; cgst: number; sgst: number; tax: number; amount: number }[]
  summary: ReturnType<typeof summaryByRate>
  totals: { taxable: number; igst: number; cgst: number; sgst: number; roundOff: number; grand: number }
  words: string
  /** RKS documents only (the revised RKS formats): the booking's HBL and shipment parties, and the CIN. Null for Kinetic. */
  rks: RksShipment | null
  /** 22 Dec (SQL 2660): not approved by all three yet. The PDF then says so across the page, so it can never pass for the real one. */
  hold?: boolean
  /** made in the ERP and issued: its PDF is kept (SQL 3316) */
  issued?: boolean
}

/** What the revised RKS formats print in the Shipment box, all from the booking (ff_shipments and its containers). */
export interface RksShipment {
  mode: string; hbl: string; shipper: string; consignee: string; vesselVoyage: string; containers: string
  pol: string; pod: string; fpod: string; containerNos: string; cin: string | null
  /** 21 Dec (Ameya): the booking's POL ETD and POD ETA (ff_shipments.pol_etd / pod_eta), read live, as the PDF's dd/mm/yyyy; '' when not set */
  polEtd?: string; podEta?: string
}

/** The Containers line on invoices: the ERP's one container formatter, without the "(type not set)" words on a printed invoice. */
export const invContainers = (o: ContainerSource): string => containerBreakdown(o).replace(` ${TYPE_NOT_SET}`, '').trim()

/** Settings terms minus any bank-details lines: on the RKS formats the bank details print only in their own box. */
export const termsWithoutBank = (terms: string[]): string[] =>
  terms.filter((t) => !/bank\s*details|beneficiary|benificiary|account\s*(no|number)|a\/c\s*no|ifsc|swift/i.test(t))

/** A GSTIN / GSTN, PAN or CIN line in the terms ("CIN : U52292..."): on the RKS formats these print in the header, not the terms (17 Dec). */
const idLine = /^\s*(gstin|gstn|gst\s*no\.?|gst|pan(\s*no\.?)?|cin(\s*no\.?)?)\s*[:\-]/i
/** The RKS terms: no bank lines and no GSTIN, PAN or CIN lines. */
export const rksTerms = (terms: string[]): string[] => termsWithoutBank(terms).filter((t) => !idLine.test(t))
/** The CIN as written in the terms, for when Company settings has none. */
export const cinFromTerms = (terms: string[]): string | null => {
  for (const t of terms) { const m = /^\s*cin(\s*no\.?)?\s*[:\-]\s*([A-Z0-9]{21})\b/i.exec(t); if (m) return m[2].toUpperCase() }
  return null
}

/**
 * The customer's full billing address (Siddharth, 17 Dec: "customer address arent coming in full"). The invoice saved only the
 * first address line, city, state and PIN (or the raw address when the line was blank), so the rest of a longer address and the
 * country were lost. This starts from the longest of the saved address, the party's raw address and its address line, then adds
 * the city, state, PIN and country wherever the text does not already hold them.
 */
export function fullAddress(saved: string | null | undefined, p?: Record<string, unknown> | null): string {
  const t = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const cands = [t(saved), t(p?.address_raw), t(p?.address_line)].filter(Boolean).sort((a, b) => b.length - a.length)
  let out = cands[0] ?? ''
  const has = (x: string) => out.toLowerCase().replace(/\s+/g, ' ').includes(x.toLowerCase().replace(/\s+/g, ' '))
  for (const part of [t(p?.city), t(p?.state), t(p?.postal_code), t(p?.country)]) if (part && !has(part)) out = out ? `${out}, ${part}` : part
  return out
}

/** Thrown when a Tax Invoice is held back until the customer's TDS letter is uploaded (SQL 1520). Its message is for the user. */
export class TdsLetterBlock extends Error { constructor(msg: string) { super(msg); this.name = 'TdsLetterBlock' } }

/** `asTax`: a draft shown to the approvers as the Tax Invoice it will become (its number is given on the last approval). */
export async function loadInvoiceSnapshot(invoiceId: string, { asTax = false, draft = false }: { asTax?: boolean; /** opened before the approval (28 Dec): always printed as not approved */ draft?: boolean } = {}): Promise<InvoiceSnapshot> {
  const { data: inv, error } = await supabase.from('invoices').select('*').eq('id', invoiceId).maybeSingle()
  if (error || !inv) throw new Error(error?.message ?? 'Invoice not found')
  // 1520 (change 2, 19 Dec 2026): the customer cut TDS on this job and their TDS letter is not on the booking yet, so the Tax Invoice
  // is not built, viewed or downloaded anywhere (every invoice PDF is built from this snapshot)
  if (inv.type === 'AR' && inv.doc_kind === 'Tax Invoice') {
    const { data: why } = await supabase.rpc('invoice_tds_block', { p_invoice: invoiceId })
    if (typeof why === 'string' && why) throw new TdsLetterBlock(why)
  }
  const [{ data: ls }, { data: cs }] = await Promise.all([
    supabase.from('invoice_lines').select('*').eq('invoice_id', invoiceId).order('line_no'),
    supabase.from('company_settings').select('legal_name, corporate_address, gstin, pan, logo_path').maybeSingle(),
  ])
  const pid = await loadPrintIdentity()
  const partyRow = inv.party_id ? (await supabase.from('parties').select('address_line, address_raw, city, state, postal_code, country').eq('id', inv.party_id).maybeSingle()).data as Record<string, unknown> | null : null
  if (!cs) throw new Error('Company settings are missing')

  let logoUrl: string | null = null
  if (cs.logo_path) {
    const { data } = await supabase.storage.from('company-assets').createSignedUrl(cs.logo_path, 300)
    logoUrl = data?.signedUrl ?? null
  }

  // Shipment block: from the booking (Kinetic) or the shipment (RKS).
  let shipment: InvoiceSnapshot['shipment'] = { mode: '', origin: '', containers: '', blAwb: '', destination: '', vesselVoyage: '' }
  let bookingRef = ''
  let rks: RksShipment | null = null
  if (inv.booking_id) {
    const { data: b } = await supabase.from('bookings').select('booking_ref, direction, shipment_type, pol, pod, number_of_containers, size_of_container, container_qty, container_type, hbl_no, mbl_no, vessel_name, voyage_no, shipper, consignee, container_details').eq('id', inv.booking_id).maybeSingle()
    if (b) {
      bookingRef = b.booking_ref
      // 28 Dec: the new booking form fills only container_qty and container_type (KLNVO2627000063 printed "-")
      shipment = {
        mode: [b.shipment_type || 'Sea FCL', b.direction].filter(Boolean).join(' · '), origin: b.pol ?? '', destination: b.pod ?? '',
        containers: invContainers({ count: b.number_of_containers || b.container_qty, size: b.size_of_container, type: b.container_type }), blAwb: b.hbl_no || b.mbl_no || '',
        vesselVoyage: [b.vessel_name, b.voyage_no].filter(Boolean).join(' / '),
      }
      // Kinetic NVOCC (17 Dec build): its invoices and notes print on the RKS formats too, with the booking's shipment block
      const { data: kcs } = await supabase.from('company_settings').select('cin').maybeSingle()
      const boxNos = (Array.isArray(b.container_details) ? b.container_details as { containerNo?: string | null }[] : [])
        .map((c) => (c?.containerNo ?? '').trim()).filter(Boolean)
      rks = {
        mode: shipment.mode, hbl: b.hbl_no ?? '', shipper: (b.shipper as string | null) ?? '', consignee: (b.consignee as string | null) ?? '',
        vesselVoyage: shipment.vesselVoyage, containers: shipment.containers, pol: shipment.origin, pod: shipment.destination, fpod: '',
        containerNos: boxNos.join(', '), cin: ((kcs as { cin?: string | null } | null)?.cin) || null,
      }
    }
  } else if (inv.ff_shipment_id) {
    const { data: f } = await supabase.from('ff_shipments').select('ref, mode, origin, destination, number_of_containers, size_of_container, awb_no, mbl_no, lr_number, vessel_name, voyage_no').eq('id', inv.ff_shipment_id).maybeSingle()
    if (f) {
      bookingRef = f.ref
      shipment = {
        mode: f.mode, origin: f.origin ?? '', destination: f.destination ?? '',
        containers: invContainers({ count: f.number_of_containers, size: f.size_of_container }), blAwb: f.awb_no || f.mbl_no || f.lr_number || '',
        vesselVoyage: [f.vessel_name, f.voyage_no].filter(Boolean).join(' / '),
      }
      rks = await loadRksShipment(inv.ff_shipment_id, shipment, true)
    }
  }

  // 23 Dec (SQL 2880): an ERP invoice with no booking prints on the same format, without the shipment box
  const noJob = !inv.booking_id && !inv.ff_shipment_id && !!inv.made_in_erp
  if (noJob) {
    const { data: c } = await supabase.from('company_settings').select('cin').maybeSingle()
    rks = { mode: '', hbl: '', shipper: '', consignee: '', vesselVoyage: '', containers: '', pol: '', pod: '', fpod: '', containerNos: '', cin: (c as { cin?: string | null } | null)?.cin || null }
  }

  let against: string | null = null
  if (inv.against_invoice_id) {
    const { data: a } = await supabase.from('invoices').select('zoho_invoice_number, erp_ref, invoice_no').eq('id', inv.against_invoice_id).maybeSingle()
    // 17 Dec: an RKS tax invoice carries its own ERP number (RKS2627056 ...), the same number Zoho gets
    against = (/^RKS\d/.test(a?.erp_ref ?? '') ? a?.erp_ref : null) ?? a?.zoho_invoice_number ?? a?.erp_ref ?? a?.invoice_no ?? null
  }

  const taxType = inv.tax_treatment as TaxType
  const rows = (ls ?? []) as Record<string, unknown>[]
  const editor: EditorLine[] = rows.map((l) => ({ key: String(l.id), itemId: null, name: String(l.particulars), sac: (l.sac_code as string) ?? null, narration: '', qty: Number(l.qty), uom: String(l.uom ?? ''), currency: String(l.currency), exRate: Number(l.ex_rate), rate: Number(l.rate), discount: Number(l.discount), gstRate: Number(l.gst_rate), source: 'typed', validTo: null }))
  // RKS (C8): each line has its own currency and rate. A line from before C8 (no inr_amount) is read as amount x the invoice rate.
  // Kinetic NVOCC in dollars too: the database keeps the rupees of every line, also of an INR line on it
  const inRupees = rows.length > 0 && rows.every((l) => l.inr_amount != null)
  const perLine = !!inv.ff_shipment_id || noJob || (inv.currency !== 'INR' && inRupees)
  const fmt2 = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const inrOf = (l: Record<string, unknown>) => (l.inr_amount != null ? Number(l.inr_amount) : Math.round(Number(l.amount) * (inv.currency === 'INR' ? 1 : Number(inv.fx_rate)) * 100) / 100)
  const exOf = (l: Record<string, unknown>) => (String(l.currency) === 'INR' ? 1 : l.inr_amount == null && String(l.currency) === inv.currency ? Number(inv.fx_rate) || Number(l.ex_rate) : Number(l.ex_rate))
  const perCur = new Map<string, number>()
  for (const l of rows) perCur.set(String(l.currency), Math.round(((perCur.get(String(l.currency)) ?? 0) + Number(l.qty) * Number(l.rate) * (1 - Number(l.discount_pct ?? 0) / 100)) * 100) / 100)
  const byCurrency = perLine && perCur.size > 1 ? [...perCur.entries()].map(([c, a]) => `${c} ${fmt2(a)}`).join(' + ') : null
  // 22 Dec (SQL 2660): an unapproved RKS invoice or note prints as not approved
  const hold = draft || !inv.locked_at && inv.type === 'AR' && (!!inv.ff_shipment_id || noJob) && (asTax || !!(await approvalStates([invoiceId])).get(invoiceId)?.hold)
  const preview = asTax && inv.doc_kind === 'Proforma'
  const proforma = inv.doc_kind === 'Proforma' && !preview
  const title = inv.doc_kind === 'Credit Note' ? 'CREDIT NOTE' : inv.doc_kind === 'Debit Note' ? 'DEBIT NOTE' : proforma ? 'PROFORMA INVOICE' : 'TAX INVOICE'
  const legal = cs.legal_name as string
  const igstSum = rows.reduce((a, l) => a + Number(l.igst_amount), 0)
  const cgstSum = rows.reduce((a, l) => a + Number(l.cgst_amount), 0)
  const sgstSum = rows.reduce((a, l) => a + Number(l.sgst_amount), 0)

  return {
    title, proforma,
    company: {
      legalName: legal,
      addressLines: String(pid.invoice_address ?? cs.corporate_address ?? '').split('\n').filter(Boolean),
      gstin: cs.gstin, pan: cs.pan, logoUrl,
      bank: { beneficiary: legal, bank: pid.bank_name ?? '', account: pid.bank_account ?? '', ifsc: pid.bank_ifsc ?? '' },
      terms: (pid.invoice_terms ?? []).map((t) => t.replace(/\{company\}/g, legal)),
    },
    billTo: { name: inv.party_name ?? '', address: fullAddress(inv.party_address, partyRow), gstin: inv.party_gstin, state: inv.party_state, stateCode: inv.party_state_code },
    details: {
      // Zoho's number once the invoice is in Zoho, otherwise the ERP reference. A proforma never carries a GST invoice number.
      // 17 Dec: an RKS tax invoice is numbered in the ERP (RKS2627056, RKS2627057 ...; SQL 1273) and Zoho gets that same number, so it comes first.
      number: preview ? 'Given on final approval' : proforma ? inv.erp_ref ?? inv.invoice_no ?? '' : (/^RKS\d/.test(inv.erp_ref ?? '') ? inv.erp_ref : null) ?? inv.zoho_invoice_number ?? inv.erp_ref ?? inv.invoice_no ?? '',
      date: fmtDate(inv.invoice_date), booking: bookingRef, against, customerPo: (inv as { customer_po_number?: string | null }).customer_po_number ?? null,
      placeOfSupply: inv.tax_treatment === 'ZERO_RATED_LUT' ? 'Outside India · zero-rated' : `${inv.place_of_supply ?? ''} (${inv.place_of_supply_code ?? ''}) · ${inv.tax_treatment === 'IGST' ? 'IGST applies' : 'CGST + SGST apply'}`,
    },
    shipment, taxType, currency: inv.currency, exchangeRate: inv.currency !== 'INR' && !perLine ? Number(inv.fx_rate) : null, invoiceRate: inv.currency !== 'INR' ? Number(inv.fx_rate) || null : null, byCurrency,
    lut: inv.tax_treatment === 'ZERO_RATED_LUT' ? inv.lut_number ?? pid.lut_number : null,
    lines: rows.map((l, i) => {
      const cur = String(l.currency)
      const foreign = cur !== inv.currency
      return {
        n: i + 1, name: itemCase(String(l.particulars)), narration: (l.narration as string) ?? null,
        original: perLine ? (cur === 'INR' && inv.currency === 'INR' ? null : `${cur} ${fmt2(Number(l.rate))} @ ${exOf(l)} INR = INR ${fmt2(inrOf(l))}`) : foreign ? `${cur} ${fmt2(Number(l.rate))} @ ${Number(l.ex_rate)}` : null,
        sac: String(l.sac_code ?? ''), qty: Number(l.qty), uom: String(l.uom ?? ''), cur, fcRate: Number(l.rate), fx: perLine ? exOf(l) : Number(l.ex_rate) || 1,
        // The Rate column is in the invoice currency: foreign lines show their converted unit rate
        rate: Number(l.qty) ? Number(l.amount) / Number(l.qty) : Number(l.rate), discount: Number(l.discount ?? 0) > 0 || Number(l.discount_pct ?? 0) > 0 ? Math.max(0, Math.round((Number(l.amount) - Number(l.taxable_amount)) * 100) / 100) : 0, discountPct: Number(l.discount_pct ?? 0) > 0 ? Number(l.discount_pct) : null,
        taxable: Number(l.taxable_amount), gstRate: Number(l.gst_rate),
        igst: Number(l.igst_amount), cgst: Number(l.cgst_amount), sgst: Number(l.sgst_amount),
        tax: Number(l.igst_amount) + Number(l.cgst_amount) + Number(l.sgst_amount), amount: Number(l.line_total),
      }
    }),
    summary: summaryByRate(editor, inv.currency, taxType, inRupees ? { rate: Number(inv.fx_rate) || 0 } : undefined),
    totals: { taxable: Number(inv.subtotal), igst: igstSum, cgst: cgstSum, sgst: sgstSum, roundOff: Number(inv.round_off), grand: Number(inv.grand_total ?? inv.total_inr) },
    words: inv.amount_in_words ?? '',
    rks, hold, issued: !!inv.locked_at && !!inv.made_in_erp && inv.type === 'AR' && !inv.deleted_at,
  }
}

/**
 * The Shipment box of the revised RKS formats: HBL No. from the booking (ff_shipments.hbl_no, no fallback to MBL or AWB),
 * shipper, consignee, POL, POD, FPOD and the container numbers. A column this person cannot read just prints blank.
 */
export async function loadRksShipment(ffId: string, base?: InvoiceSnapshot['shipment'], withDates = false): Promise<RksShipment> {
  const [{ data: x }, { data: cn }, { data: cs }] = await Promise.all([
    supabase.from('ff_shipments').select('mode, booking_type, hbl_no, shipper, consignee, port_of_loading, origin, destination, fpod, vessel_name, voyage_no, number_of_containers, size_of_container, container_type, pol_etd, pod_eta').eq('id', ffId).maybeSingle(),
    supabase.from('ff_containers').select('container_no, size_type').eq('ff_shipment_id', ffId).order('created_at').order('id'),
    supabase.from('company_settings').select('cin').maybeSingle(),
  ])
  const r = (x ?? {}) as Record<string, string | null>
  const rows = (cn ?? []) as { container_no: string | null; size_type: string | null }[]
  const boxes = rows.filter((c) => c.container_no)
  // containers (17 Dec fix): the container rows' own types first, grouped ("2 × 40HC, 1 × 20GP"); then the booking's size/type;
  // never a bare "1 ×" when the booking has a count but no size typed. Every row counts, numbered or not: RKS bookings
  // keep the type on rows made before the container numbers are known (RKSF2627000054-58)
  const containersText = invContainers({ count: r.number_of_containers, types: groupTypes(rows.map((c) => c.size_type)), size: r.size_of_container, type: r.container_type })
  return {
    mode: [r.mode || base?.mode || '', r.booking_type || ''].filter(Boolean).join(' · '),
    hbl: r.hbl_no ?? '',
    shipper: r.shipper ?? '', consignee: r.consignee ?? '',
    vesselVoyage: [r.vessel_name, r.voyage_no].filter(Boolean).join(' / ') || base?.vesselVoyage || '',
    containers: containersText || base?.containers || '',
    pol: r.port_of_loading || r.origin || base?.origin || '', pod: r.destination || base?.destination || '', fpod: r.fpod ?? '',
    containerNos: boxes.map((c) => c.container_no).join(', '),
    cin: ((cs as { cin?: string | null } | null)?.cin) || null,
    // sales documents only (invoices and notes); the purchase invoice keeps its box as it was
    ...(withDates ? { polEtd: fmtDate(r.pol_etd), podEta: fmtDate(r.pod_eta) } : {}),
  }
}
