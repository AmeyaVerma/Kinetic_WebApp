import { supabase } from '../supabaseClient'
import { amountInWords, gstStateName, r2 } from '../invoiceCalc'
import { fmtDate } from '../dates'
import { cinFromTerms, fullAddress, loadInvoiceSnapshot, loadRksShipment, rksTerms, type InvoiceSnapshot } from './invoiceSnapshot'
import type { NoteSnapshot } from './noteSnapshot'
import { loadPrintIdentity } from '../identity'
import type { RksDoc, RksLine, RksTax } from './templates/RksDocument'

/** GST summary per rate, from the saved line figures (so it always adds up to the lines printed above it). */
export function summaryOf(lines: RksLine[]): RksDoc['summary'] {
  const m = new Map<number, RksDoc['summary'][number]>()
  for (const l of lines) {
    const e = m.get(l.gstRate) ?? { rate: l.gstRate, taxable: 0, cgst: 0, sgst: 0, igst: 0 }
    e.taxable = r2(e.taxable + l.taxable); e.cgst = r2(e.cgst + l.cgst); e.sgst = r2(e.sgst + l.sgst); e.igst = r2(e.igst + l.igst)
    m.set(l.gstRate, e)
  }
  return [...m.values()].sort((a, b) => a.rate - b.rate)
}

const bankRows = (b: InvoiceSnapshot['company']['bank']): [string, string][] => [['Beneficiary', b.beneficiary], ['Bank', b.bank], ['Account no.', b.account], ['IFSC / RTGS', b.ifsc]]

/** Proforma, Tax Invoice, Credit Note and Debit Note in the revised RKS format, from the saved invoice. */
export function rksDocFromInvoice(s: InvoiceSnapshot, note?: NoteSnapshot | null): RksDoc {
  const cn = s.title === 'CREDIT NOTE'
  const dn = s.title === 'DEBIT NOTE'
  const lines: RksLine[] = s.lines.map((l) => ({
    n: l.n, name: l.name, sub: [l.narration].filter((x): x is string => !!x), sac: l.sac, qty: l.qty, uom: l.uom || 'NOS',
    rate: l.rate, cur: l.cur && l.cur !== s.currency ? l.cur : null, fcRate: l.fcRate, fx: l.cur === 'INR' && s.invoiceRate ? s.invoiceRate : l.fx,
    ...(l.discount > 0 ? { discount: l.discount, discountPct: l.discountPct } : {}),
    taxable: l.taxable, gstRate: s.taxType === 'ZERO_RATED_LUT' ? 0 : l.gstRate, cgst: l.cgst, sgst: l.sgst, igst: l.igst, amount: l.amount,
  }))
  const remarks: string[] = []
  if (s.currency !== 'INR' && s.exchangeRate) remarks.push(`Exchange rate: 1 ${s.currency} = ${s.exchangeRate} INR`)
  if (s.taxType === 'ZERO_RATED_LUT') remarks.push(`Zero-rated supply under LUT ${s.lut ?? ''}`.trim())
  const pf = s.title === 'PROFORMA INVOICE'
  const against = s.details.against ? [s.details.against, note?.againstDate].filter(Boolean).join(' · ') : ''
  const details: [string, string][] = cn || dn
    ? [[cn ? 'Credit note no.' : 'Debit note no.', s.details.number], ['Date', s.details.date], ...(against ? [['Against invoice', against] as [string, string]] : []), ['Place of supply', s.details.placeOfSupply], ['Booking', s.details.booking]]
    : [[pf ? 'Proforma no.' : 'Invoice no.', s.details.number], ['Date', s.details.date], ['Place of supply', s.details.placeOfSupply], ...(s.proforma ? [] : [['Reverse charge', 'No'] as [string, string]]), ...(s.details.customerPo ? [['Customer PO', s.details.customerPo] as [string, string]] : []), ['Booking', s.details.booking]]
  return {
    title: s.title, sub: s.hold ? 'Waiting for approval, not valid as an invoice' : pf ? 'Proforma, not a tax invoice' : 'Original for recipient',
    watermark: s.hold ? 'NOT APPROVED' : s.proforma ? 'PROFORMA' : null, hold: !!s.hold,
    company: { legalName: s.company.legalName, addressLines: s.company.addressLines, gstin: s.company.gstin, pan: s.company.pan, cin: s.rks?.cin || cinFromTerms(s.company.terms), logoUrl: s.company.logoUrl },
    partyLabel: cn ? 'Credit to' : dn ? 'Debit to' : 'Bill to',
    party: s.billTo,
    detailsLabel: cn ? 'Credit note details' : dn ? 'Debit note details' : pf ? 'Proforma details' : 'Invoice details',
    details: details.filter(([, v]) => v),
    docLabel: cn ? 'Credit note no.' : dn ? 'Debit note no.' : pf ? 'Proforma no.' : 'Invoice no.', docNo: s.details.number,
    note: note?.reason || null,
    // POL ETD / POD ETA print on RKS's own documents only (21 Dec); Kinetic's stay as they were
    ship: !s.details.booking ? null : s.rks && !/^rks/i.test(s.company.legalName) ? { ...s.rks, polEtd: undefined, podEta: undefined } : s.rks,
    taxType: s.taxType as RksTax, currency: s.currency, lines, remarks,
    summary: summaryOf(lines),
    totals: { taxable: s.totals.taxable, cgst: s.totals.cgst, sgst: s.totals.sgst, igst: s.totals.igst, roundOff: s.totals.roundOff, grand: s.totals.grand },
    totalLabel: cn ? `Total credit (${s.currency})` : dn ? `Total debit (${s.currency})` : `Total (${s.currency})`,
    chip: cn ? 'Credit note: reduces the amount the customer owes us' : dn ? 'Debit note: adds to the amount the customer owes us' : null,
    words: s.words,
    // nobody pays us on a credit note
    bankTitle: cn ? 'Our bank details' : 'Bank details for remittance', bank: s.company.bank.account ? bankRows(s.company.bank) : 'Bank details print for Accounts and Admin.',
    terms: rksTerms(s.company.terms),
    footLeft: null,
    // Kinetic Line prints on the same format with its wide logo (1600 x 236)
    logoSize: /^rks/i.test(s.company.legalName) ? null : [170, 25],
  }
}

/** Builds any RKS sales document (Proforma, Tax Invoice, Credit or Debit Note) for one invoice id. */
export async function loadRksInvoiceDoc(invoiceId: string): Promise<RksDoc> {
  const snap = await loadInvoiceSnapshot(invoiceId)
  if (snap.title === 'CREDIT NOTE' || snap.title === 'DEBIT NOTE') {
    const { loadNoteSnapshot } = await import('./noteSnapshot')
    return rksDocFromInvoice(snap, await loadNoteSnapshot(invoiceId))
  }
  return rksDocFromInvoice(snap)
}

/**
 * The RKS Purchase Invoice: a vendor or agent bill entered on a booking (vendor_bills with purchase = true), printed for
 * the internal record. No purchase number and no entry date on it (Siddharth, 17 Dec); the vendor's own invoice number is
 * the reference. Each line's amount is its taxable value; GST comes from the bill's GST rate (none when the bill has none),
 * CGST + SGST when the vendor's GSTIN is in the company's state, else IGST.
 */
export async function loadRksPurchaseDoc(billId: string): Promise<RksDoc> {
  const { data: b, error } = await supabase.from('vendor_bills').select('*').eq('id', billId).maybeSingle()
  if (error || !b) throw new Error(error?.message ?? 'Purchase invoice not found')
  const bill = b as Record<string, unknown>
  const [{ data: ls }, { data: cs }, pid] = await Promise.all([
    supabase.from('vendor_bill_lines').select('*').eq('bill_id', billId).order('line_no'),
    supabase.from('company_settings').select('legal_name, corporate_address, gstin, pan, cin, logo_path, state_code').maybeSingle(),
    loadPrintIdentity(),
  ])
  if (!cs) throw new Error('Company settings are missing')
  let logoUrl: string | null = null
  if (cs.logo_path) logoUrl = (await supabase.storage.from('company-assets').createSignedUrl(cs.logo_path as string, 300)).data?.signedUrl ?? null

  // the vendor: the agent master row, and its party (address, GSTIN, state) when linked
  let vendor: RksDoc['party'] = { name: String(bill.vendor_name ?? ''), address: '', gstin: null, state: null, stateCode: null }
  let vbank: [string, string][] | null = null
  if (bill.vendor_agent_id) {
    const { data: a } = await supabase.from('agents').select('*').eq('id', bill.vendor_agent_id as string).maybeSingle()
    const ag = (a ?? {}) as Record<string, string | null>
    let pt: Record<string, string | null> = {}
    if (ag.party_id) pt = ((await supabase.from('parties').select('*').eq('id', ag.party_id).maybeSingle()).data ?? {}) as Record<string, string | null>
    const gstin = pt.gstin || ag.gst_no || null
    const code = gstin && /^\d{2}/.test(gstin) ? gstin.slice(0, 2) : null
    vendor = {
      name: vendor.name || ag.name || '', gstin,
      address: fullAddress(null, ag.party_id ? pt : { country: ag.country }),
      state: (code ? gstStateName(code) : null) ?? pt.state ?? null, stateCode: code,
    }
    if (ag.bank_account) vbank = [['Bank', ag.bank_name ?? ''], ['Account no.', ag.bank_account], ...(ag.bank_ifsc ? [['IFSC', ag.bank_ifsc] as [string, string]] : []), ...(ag.bank_swift ? [['SWIFT', ag.bank_swift] as [string, string]] : [])]
  }
  const home = String(cs.state_code ?? '27')
  const gstRate = Number(bill.gst_rate ?? 0) || 0
  const taxType: RksTax = vendor.stateCode && vendor.stateCode === home ? 'CGST_SGST' : 'IGST'
  const fx = Number(bill.fx_rate ?? 1) || 1
  const lines: RksLine[] = ((ls ?? []) as Record<string, unknown>[]).map((l, i) => {
    const cur = String(l.currency ?? 'INR')
    const amt = Number(l.amount ?? 0)
    const taxable = r2(cur === 'INR' ? amt : amt * fx)
    const tax = r2((taxable * gstRate) / 100)
    const half = r2(tax / 2)
    return {
      n: i + 1, name: String(l.item_name ?? ''), sub: [l.narration as string | null].filter((x): x is string => !!x), sac: String(bill.sac_code ?? ''), qty: 1, uom: 'NOS',
      rate: taxable, cur: cur === 'INR' ? null : cur, fcRate: amt, fx,
      taxable, gstRate, cgst: taxType === 'CGST_SGST' ? half : 0, sgst: taxType === 'CGST_SGST' ? r2(tax - half) : 0, igst: taxType === 'IGST' ? tax : 0, amount: r2(taxable + tax),
    }
  })
  const sum = (k: 'taxable' | 'cgst' | 'sgst' | 'igst' | 'amount') => r2(lines.reduce((a, l) => a + l[k], 0))
  const gross = sum('amount')
  const grand = Math.round(gross)
  const ship = bill.ff_shipment_id ? await loadRksShipment(bill.ff_shipment_id as string) : null
  let bookingRef = ''
  if (bill.ff_shipment_id) bookingRef = ((await supabase.from('ff_shipments').select('ref').eq('id', bill.ff_shipment_id as string).maybeSingle()).data as { ref?: string } | null)?.ref ?? ''
  const pos = vendor.stateCode ? `${vendor.state ?? ''} (${vendor.stateCode}) · ${taxType === 'IGST' ? 'IGST applies' : 'CGST + SGST apply'}` : ''
  // 1270 TDS (Siddharth, 17 Dec): the slab's name and % copied onto the bill; TDS = % of the taxable value (before GST)
  const tdsRate = Number(bill.tds_rate ?? 0) || 0
  const tdsAmt = tdsRate > 0 ? r2((sum('taxable') * tdsRate) / 100) : 0
  const tds = tdsRate > 0 ? { label: `${String(bill.tds_name ?? 'TDS')} (${tdsRate}%)`, amount: tdsAmt, net: r2(grand - tdsAmt), netLabel: 'Net payable (INR)' } : null
  const legal = String(cs.legal_name ?? '')
  const pTerms = (pid.invoice_terms ?? []).map((t) => t.replace(/\{company\}/g, legal))
  const vno = String(bill.vendor_invoice_no ?? '')
  const details: [string, string][] = [['Vendor inv. no.', vno], ['Place of supply', pos], ['Reverse charge', 'No'], ['Due date', bill.due_date ? fmtDate(bill.due_date as string) : ''], ['Booking', bookingRef]]
  return {
    title: 'PURCHASE INVOICE', sub: 'Vendor bill entry, for internal record', watermark: null,
    company: { legalName: legal, addressLines: String(pid.invoice_address ?? cs.corporate_address ?? '').split('\n').filter(Boolean), gstin: (cs.gstin as string) ?? null, pan: (cs.pan as string) ?? null, cin: (cs.cin as string) || cinFromTerms(pTerms), logoUrl },
    partyLabel: 'Bill from (vendor)', party: vendor,
    detailsLabel: 'Purchase details', details: details.filter(([, v]) => v),
    docLabel: 'Vendor inv. no.', docNo: vno || bookingRef,
    note: null, ship, taxType, currency: 'INR', lines,
    remarks: lines.some((l) => l.cur) ? [`USD lines converted at 1 USD = ${fx} INR`] : [],
    summary: summaryOf(lines),
    totals: { taxable: sum('taxable'), cgst: sum('cgst'), sgst: sum('sgst'), igst: sum('igst'), roundOff: r2(grand - gross), grand },
    totalLabel: tds ? 'Invoice total (INR)' : 'Total payable (INR)', chip: 'Purchase: amount we owe the vendor', tds,
    words: amountInWords(grand, 'INR'),
    bankTitle: 'Vendor bank details for payment', bank: vbank ?? 'Taken from the vendor record',
    terms: rksTerms(pTerms),
    footLeft: null,
  }
}
