import { loadPrintIdentity } from '../identity'
import { supabase } from '../supabaseClient'
import { summaryByRate, type EditorLine, type TaxType } from '../invoiceCalc'
import { fmtDate } from '../dates'
import { shownNo } from '../containerSlots'
import { fillTerm } from './termsText'

/**
 * Everything the invoice PDF prints, read from the saved invoice and Company settings (REQ-173). Nothing is typed on
 * the PDF: the numbers are the ones the database calculated and locked, and bank details come only from settings.
 */
export interface InvoiceSnapshot {
  title: 'TAX INVOICE' | 'PROFORMA INVOICE' | 'CREDIT NOTE' | 'DEBIT NOTE'
  proforma: boolean
  /** termsCarryBank: the terms hold the bank lines themselves (17 Dec, RKS's own terms block), so the separate bank box is not printed. */
  company: { legalName: string; addressLines: string[]; gstin: string | null; pan: string | null; logoUrl: string | null; bank: { beneficiary: string; bank: string; account: string; ifsc: string }; terms: string[]; termsCarryBank: boolean }
  billTo: { name: string; address: string; gstin: string | null; state: string | null; stateCode: string | null }
  details: { number: string; date: string; placeOfSupply: string; booking: string; against: string | null; customerPo?: string | null }
  /** 17 Dec (Ameya): HBL No. (not BL / AWB), POL, POD, FPOD, Shipper, Consignee and the container numbers. */
  shipment: { mode: string; pol: string; pod: string; fpod: string; hblNo: string; shipper: string; consignee: string; containers: string; vesselVoyage: string }
  taxType: TaxType
  currency: string
  exchangeRate: number | null
  /** RKS (C8): money per line currency, e.g. "USD 1,200.00 + INR 8,500.00"; null when every line is in the invoice currency or the invoice is a Kinetic one. */
  byCurrency: string | null
  lut: string | null
  lines: { n: number; name: string; narration: string | null; original: string | null; sac: string; qty: number; uom: string; rate: number; taxable: number; gstRate: number; igst: number; cgst: number; sgst: number; tax: number; amount: number }[]
  summary: ReturnType<typeof summaryByRate>
  totals: { taxable: number; igst: number; cgst: number; sgst: number; roundOff: number; grand: number }
  words: string
}

export async function loadInvoiceSnapshot(invoiceId: string): Promise<InvoiceSnapshot> {
  const { data: inv, error } = await supabase.from('invoices').select('*').eq('id', invoiceId).maybeSingle()
  if (error || !inv) throw new Error(error?.message ?? 'Invoice not found')
  const [{ data: ls }, { data: cs }] = await Promise.all([
    supabase.from('invoice_lines').select('*').eq('invoice_id', invoiceId).order('line_no'),
    supabase.from('company_settings').select('legal_name, corporate_address, gstin, pan, cin, logo_path').maybeSingle(),
  ])
  const pid = await loadPrintIdentity()
  if (!cs) throw new Error('Company settings are missing')

  let logoUrl: string | null = null
  if (cs.logo_path) {
    const { data } = await supabase.storage.from('company-assets').createSignedUrl(cs.logo_path, 300)
    logoUrl = data?.signedUrl ?? null
  }

  // Shipment block: from the booking (Kinetic) or the shipment (RKS). A party field can hold the address under the name: the first line is the name.
  const firstLine = (v: unknown) => String(v ?? '').split('\n').map((x) => x.trim()).find(Boolean) ?? ''
  const boxes = (count: unknown, size: unknown, nos: (string | null | undefined)[]) => {
    const n = nos.map((x) => shownNo(x)).filter((x): x is string => !!x)
    const head = count ? `${count} × ${size ?? ''}`.trim() : ''
    return n.length ? `${head ? `${head}: ` : ''}${n.join(', ')}` : head
  }
  let shipment: InvoiceSnapshot['shipment'] = { mode: '', pol: '', pod: '', fpod: '', hblNo: '', shipper: '', consignee: '', containers: '', vesselVoyage: '' }
  let bookingRef = ''
  if (inv.booking_id) {
    const { data: b } = await supabase.from('bookings').select('booking_ref, direction, shipment_type, pol, pod, final_place_of_discharge, shipper, consignee, number_of_containers, size_of_container, container_nos, hbl_no, vessel_name, voyage_no').eq('id', inv.booking_id).maybeSingle()
    if (b) {
      bookingRef = b.booking_ref
      shipment = {
        mode: [b.shipment_type || 'Sea FCL', b.direction].filter(Boolean).join(' · '), pol: b.pol ?? '', pod: b.pod ?? '', fpod: b.final_place_of_discharge ?? '',
        hblNo: b.hbl_no ?? '', shipper: firstLine(b.shipper), consignee: firstLine(b.consignee),
        containers: boxes(b.number_of_containers, b.size_of_container, Array.isArray(b.container_nos) ? (b.container_nos as string[]) : []),
        vesselVoyage: [b.vessel_name, b.voyage_no].filter(Boolean).join(' / '),
      }
    }
  } else if (inv.ff_shipment_id) {
    const [{ data: f }, { data: cn }] = await Promise.all([
      supabase.from('ff_shipments').select('ref, mode, origin, port_of_loading, destination, fpod, shipper, consignee, number_of_containers, size_of_container, hbl_no, vessel_name, voyage_no').eq('id', inv.ff_shipment_id).maybeSingle(),
      supabase.from('ff_containers').select('container_no').eq('ff_shipment_id', inv.ff_shipment_id).order('created_at'),
    ])
    if (f) {
      bookingRef = f.ref
      shipment = {
        // the Port of Loading is its own field; older shipments only have the lane's origin
        mode: f.mode, pol: f.port_of_loading || f.origin || '', pod: f.destination ?? '', fpod: f.fpod ?? '',
        hblNo: f.hbl_no ?? '', shipper: firstLine(f.shipper), consignee: firstLine(f.consignee),
        containers: boxes(f.number_of_containers, f.size_of_container, ((cn ?? []) as { container_no: string | null }[]).map((c) => c.container_no)),
        vesselVoyage: [f.vessel_name, f.voyage_no].filter(Boolean).join(' / '),
      }
    }
  }

  let against: string | null = null
  if (inv.against_invoice_id) {
    const { data: a } = await supabase.from('invoices').select('zoho_invoice_number, erp_ref, invoice_no').eq('id', inv.against_invoice_id).maybeSingle()
    against = a?.zoho_invoice_number ?? a?.erp_ref ?? a?.invoice_no ?? null
  }

  const taxType = inv.tax_treatment as TaxType
  const rows = (ls ?? []) as Record<string, unknown>[]
  const editor: EditorLine[] = rows.map((l) => ({ key: String(l.id), itemId: null, name: String(l.particulars), sac: (l.sac_code as string) ?? null, narration: '', qty: Number(l.qty), uom: String(l.uom ?? ''), currency: String(l.currency), exRate: Number(l.ex_rate), rate: Number(l.rate), discount: Number(l.discount), gstRate: Number(l.gst_rate), source: 'typed', validTo: null }))
  // RKS (C8): each line has its own currency and rate. A line from before C8 (no inr_amount) is read as amount x the invoice rate.
  const perLine = !!inv.ff_shipment_id
  const fmt2 = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const inrOf = (l: Record<string, unknown>) => (l.inr_amount != null ? Number(l.inr_amount) : Math.round(Number(l.amount) * (inv.currency === 'INR' ? 1 : Number(inv.fx_rate)) * 100) / 100)
  const exOf = (l: Record<string, unknown>) => (String(l.currency) === 'INR' ? 1 : l.inr_amount == null && String(l.currency) === inv.currency ? Number(inv.fx_rate) || Number(l.ex_rate) : Number(l.ex_rate))
  const perCur = new Map<string, number>()
  for (const l of rows) perCur.set(String(l.currency), Math.round(((perCur.get(String(l.currency)) ?? 0) + Number(l.qty) * Number(l.rate) * (1 - Number(l.discount_pct ?? 0) / 100)) * 100) / 100)
  const byCurrency = perLine && perCur.size > 1 ? [...perCur.entries()].map(([c, a]) => `${c} ${fmt2(a)}`).join(' + ') : null
  const proforma = inv.doc_kind === 'Proforma'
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
      // {company}, {gstin}, {pan}, {cin}, {bank_name}, {bank_account} and {bank_ifsc} in a term print the value held in Settings
      terms: (pid.invoice_terms ?? []).map((t) => fillTerm(t, { company: legal, gstin: cs.gstin, pan: cs.pan, cin: (cs as { cin?: string | null }).cin, bank_name: pid.bank_name, bank_account: pid.bank_account, bank_ifsc: pid.bank_ifsc })),
      termsCarryBank: (pid.invoice_terms ?? []).some((t) => t.includes('{bank_account}')),
    },
    billTo: { name: inv.party_name ?? '', address: inv.party_address ?? '', gstin: inv.party_gstin, state: inv.party_state, stateCode: inv.party_state_code },
    details: {
      // Zoho's number once the invoice is in Zoho, otherwise the ERP reference. A proforma never carries a GST invoice number.
      number: proforma ? inv.erp_ref ?? inv.invoice_no ?? '' : inv.zoho_invoice_number ?? inv.erp_ref ?? inv.invoice_no ?? '',
      date: fmtDate(inv.invoice_date), booking: bookingRef, against, customerPo: (inv as { customer_po_number?: string | null }).customer_po_number ?? null,
      placeOfSupply: inv.tax_treatment === 'ZERO_RATED_LUT' ? 'Outside India · zero-rated' : `${inv.place_of_supply ?? ''} (${inv.place_of_supply_code ?? ''}) · ${inv.tax_treatment === 'IGST' ? 'IGST applies' : 'CGST + SGST apply'}`,
    },
    shipment, taxType, currency: inv.currency, exchangeRate: inv.currency !== 'INR' && !perLine ? Number(inv.fx_rate) : null, byCurrency,
    lut: inv.tax_treatment === 'ZERO_RATED_LUT' ? inv.lut_number ?? pid.lut_number : null,
    lines: rows.map((l, i) => {
      const cur = String(l.currency)
      const foreign = cur !== inv.currency
      return {
        n: i + 1, name: String(l.particulars), narration: (l.narration as string) ?? null,
        original: perLine ? (cur === 'INR' && inv.currency === 'INR' ? null : `${cur} ${fmt2(Number(l.rate))} @ ${exOf(l)} INR = INR ${fmt2(inrOf(l))}`) : foreign ? `${cur} ${fmt2(Number(l.rate))} @ ${Number(l.ex_rate)}` : null,
        sac: String(l.sac_code ?? ''), qty: Number(l.qty), uom: String(l.uom ?? ''),
        // The Rate column is in the invoice currency: foreign lines show their converted unit rate
        rate: Number(l.qty) ? Number(l.amount) / Number(l.qty) : Number(l.rate), taxable: Number(l.taxable_amount), gstRate: Number(l.gst_rate),
        igst: Number(l.igst_amount), cgst: Number(l.cgst_amount), sgst: Number(l.sgst_amount),
        tax: Number(l.igst_amount) + Number(l.cgst_amount) + Number(l.sgst_amount), amount: Number(l.line_total),
      }
    }),
    summary: summaryByRate(editor, inv.currency, taxType),
    totals: { taxable: Number(inv.subtotal), igst: igstSum, cgst: cgstSum, sgst: sgstSum, roundOff: Number(inv.round_off), grand: Number(inv.grand_total ?? inv.total_inr) },
    words: inv.amount_in_words ?? '',
  }
}

