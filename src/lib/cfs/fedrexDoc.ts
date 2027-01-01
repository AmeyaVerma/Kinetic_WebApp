import type { RksDoc, RksLine, RksTax } from '../pdf/templates/RksDocument'
import type { RksReceipt } from '../pdf/templates/RksReceiptDocument'
import type { FxPaper } from '../pdf/templates/FxPaperDocument'
import type { FxLetter } from '../pdf/templates/FxLetterDocument'
import { inWords } from './charges'
import type { Advance } from './advances'

/**
 * Fedrex documents in the RKS design (Siddharth 21 Dec 2026: "format make something like rks's and put it in invoicing. sandesh sir liked the rks thing").
 * The RKS layout (RksDocument / RksReceiptDocument) with Fedrex's logo, its coral + amber colours, its company details from Settings and a CFS box
 * (job order, IGM, BE, BL, CHA, consignee, vessel) with the container table in place of the RKS Shipment box. Bank box is text only (no QR).
 * Pure builders: every figure comes from the saved invoice, note, bill or receipts; nothing is worked out again here except the GST summary per rate.
 */

/** Fedrex logo colours: coral #FA6058 and amber #FAD068; a deeper coral carries text so it reads on white */
export const FEDREX_PALETTE = { blue: '#C4372F', ink: '#2A1F1D', muted: '#6E625F', line: '#F0E4DF', box: '#EAD5CC', tint: '#FDEFE9', words: '#FFF6E0', chip: '#FDE7C0', terms: '#3E3431', faint: '#A1938F' }
export const FEDREX_LOGO_SIZE: [number, number] = [150, 34]

/** Head office and registered office when Settings has none typed yet (head office PIN 400076, Siddharth 30 Dec; without "opp. Gundecha Enclave", 31 Dec). GSTIN, PAN and bank come from Settings only. */
const HEAD_OFFICE = 'Head office: Crescent Business Square, Office No. 1009, 10th Floor, Kherani Road, Saki Naka, Andheri (East), Mumbai 400076, Maharashtra'
const REG_OFFICE = 'Registered office: A-304, Pratik Harmony, Plot No. 35, Sector 20, Kalamboli, Navi Mumbai, Raigad, Maharashtra 410218'

export interface FedrexCompany {
  legalName: string; headOffice: string; regOffice: string; email: string; phone?: string | null; gstin: string | null; pan: string | null; udyam: string | null
  bankName: string; bankAccount: string; bankIfsc: string; logoUrl: string | null
}

/** Company details from Fedrex Settings (cfs_config, cfs_private); fallbacks for the addresses only. */
export function fedrexCompany(cfg: Record<string, string>, priv: Record<string, string>, logoUrl: string | null): FedrexCompany {
  const v = (k: string) => (priv[k] || cfg[k] || '').trim()
  return {
    legalName: v('legal_name') || 'FEDREX TERMINALS',
    headOffice: v('head_office') ? `Head office: ${v('head_office')}` : HEAD_OFFICE,
    regOffice: v('gst_address') ? `Registered office: ${v('gst_address')}` : REG_OFFICE,
    phone: v('phone') || null,
    email: v('email_accounts') || 'accounts@fedrexterminals.in',
    gstin: v('gstin') || null, pan: v('pan') || null, udyam: v('udyam_no') || null,
    bankName: v('bank_name'), bankAccount: v('bank_account'), bankIfsc: v('bank_ifsc'), logoUrl,
  }
}

const r2 = (n: number) => Math.round(n * 100) / 100
// a stored time is UTC: its India day is printed, so a paper made after midnight does not carry yesterday's date
const dmy = (v: string | null | undefined) => { if (!v) return ''; const d = v.length > 10 && !Number.isNaN(Date.parse(v)) ? new Date(v).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) : v; return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` }
/** Label and value pairs in two columns, without the ones that have no value: a paper never prints a dash for something nobody typed. */
export const pairs = (list: [string, string | null | undefined][]): [string, string, string, string][] => {
  const has = list.filter((x): x is [string, string] => !!x[1]?.trim())
  return Array.from({ length: Math.ceil(has.length / 2) }, (_, i) => [...has[i * 2], ...(has[i * 2 + 1] ?? ['', '\u00a0'])] as [string, string, string, string])
}
/** "2x20', 1x40'": how sizes are written on every paper (Siddharth, 29 Dec 2026). */
export const sizeCount = (rows: { size: string | null }[]) => { const m = new Map<string, number>(); rows.forEach((x) => { const k = (x.size ?? '').match(/^\d+/)?.[0]; if (k) m.set(k, (m.get(k) ?? 0) + 1) }); return [...m].sort(([a], [b]) => a.localeCompare(b)).map(([k, n]) => `${n}x${k}'`) }
/** a charge name saved as "(40 ft)" prints as "(40')" */
const feet = (t: string) => t.replace(/\b(20|40|45) ft\b/g, "$1'")
const words = (n: number) => inWords(n).replace(/^Rupees /, '').replace(/ Only$/, '') + ' Rupees Only'

const SYSTEM_MADE = 'This is a system generated document and does not need a stamp or signature.'
/** Terms printed on every Fedrex sales document (from the Fedrex Tax Invoice they used before, kept word for word in meaning). */
export function fedrexTerms(c: FedrexCompany, storageTo?: string | null): string[] {
  // GSTIN and PAN stand under the company name: not said again here; the Udyam number is on no paper (Siddharth, 31 Dec)
  return [
    `Payment by NEFT, RTGS, cheque or DD in favour of "${c.legalName.toUpperCase()}". Please quote the invoice number and send the payment advice to ${c.email}.`,
    'This document is not a guarantee for the delivery of container or cargo. Delivery is strictly on completion of customs and other statutory formalities.',
    `Storage is charged up to ${storageTo ? dmy(storageTo) : 'the date billed'}. If a container stays longer, the extra days are billed on a debit note before the NOC for gate pass.`,
    `Cargo and containers shall be adequately insured against all possible risks during transportation and storage. ${c.legalName} assumes no liability in this regard.`,
    'If the invoice is not paid within the payment terms, interest at 18% p.a. may be charged from the date of the invoice.',
    'Subject to Mumbai jurisdiction.',
    SYSTEM_MADE,
  ]
}
/** A credit note asks for no payment, so it carries only what is about it. */
export const FEDREX_CREDIT_TERMS = ['The credit is set against the invoice named above. What is over is adjusted against the next payment or refunded on request.', 'Please tell us within 7 days if anything here differs from your books.', 'Subject to Mumbai jurisdiction.', SYSTEM_MADE]

const bankBox = (c: FedrexCompany): [string, string][] | string =>
  c.bankName || c.bankAccount ? [['Beneficiary', c.legalName.toUpperCase()], ['Bank', c.bankName], ['Account no.', c.bankAccount], ['IFSC / RTGS', c.bankIfsc]].filter(([, v]) => v) as [string, string][] : `Please ask ${c.email} for our bank details.`

export interface FxLine { description: string; sac: string | null; uom?: string | null; qty: number; rate: number; amount: number; gst_rate?: number | null; cgst?: number | null; sgst?: number | null; igst?: number | null; tariff_note?: string | null }

/** Charge lines as the RKS table wants them; lines saved before 2440 (no split) get 18% worked out the old way. */
export function fxLines(lines: FxLine[], mode: 'intra' | 'inter' | 'none'): RksLine[] {
  return lines.map((l, i) => {
    const amt = r2(Number(l.amount) || 0)
    const rate = mode === 'none' ? 0 : Number(l.gst_rate ?? 18)
    const has = (l.cgst ?? 0) + (l.sgst ?? 0) + (l.igst ?? 0) > 0
    const cg = mode === 'intra' ? (has ? Number(l.cgst) : r2((amt * rate) / 200)) : 0
    const sg = mode === 'intra' ? (has ? Number(l.sgst) : r2((amt * rate) / 200)) : 0
    const ig = mode === 'inter' ? (has ? Number(l.igst) : r2((amt * rate) / 100)) : 0
    return {
      n: i + 1, name: feet(l.description), sub: [] /* the rate note (tariff_note) is for the office and is never printed: customers get this paper (Siddharth, 31 Dec) */, sac: l.sac ?? '996711', qty: Number(l.qty) || 0, uom: l.uom || 'NOS',
      rate: Number(l.rate) || 0, cur: null, fcRate: 0, fx: 1, taxable: amt, gstRate: rate, cgst: cg, sgst: sg, igst: ig, amount: r2(amt + cg + sg + ig),
    }
  })
}

export function fxSummary(lines: RksLine[]): RksDoc['summary'] {
  const m = new Map<number, RksDoc['summary'][number]>()
  for (const l of lines) {
    const e = m.get(l.gstRate) ?? { rate: l.gstRate, taxable: 0, cgst: 0, sgst: 0, igst: 0 }
    e.taxable = r2(e.taxable + l.taxable); e.cgst = r2(e.cgst + l.cgst); e.sgst = r2(e.sgst + l.sgst); e.igst = r2(e.igst + l.igst)
    m.set(l.gstRate, e)
  }
  return [...m.values()].sort((a, b) => a.rate - b.rate)
}

const taxOf = (mode: string): RksTax => (mode === 'inter' ? 'IGST' : mode === 'none' ? 'ZERO_RATED_LUT' : 'CGST_SGST')
const stateCode = (gstin: string | null | undefined) => (gstin && /^\d{2}/.test(gstin) ? gstin.slice(0, 2) : null)

export interface FxInvoice {
  invoice_no: string; invoice_date: string; status: string; partner_code: string; proforma_no?: string | null; due_date?: string | null; delivery_date?: string | null
  customer_name: string; customer_gstin: string | null; customer_address: string | null; customer_state: string | null; customer_pan?: string | null; place_of_supply: string | null
  gst_mode: 'intra' | 'inter' | 'none'; subtotal: number; cgst: number; sgst: number; igst: number; round_off?: number | null; total: number
  rcm?: string | null; irn?: string | null; remarks?: string | null; payment_mode?: string | null
  bl_no: string | null; cha_name?: string | null; consignee_name?: string | null; vessel?: string | null; line_name?: string | null; igm_no?: string | null; igm_date?: string | null; item_no?: string | null
  boe_no?: string | null; boe_date?: string | null; item_desc?: string | null; jo_no?: string | null; jo_type?: string | null
}
export interface FxCont { container_no: string; size: string | null; cargo: string | null; scan_type: string | null; examine: string | null; weight: number | null; gate_in: string | null; storage_from: string | null; storage_to: string | null; total_days: number | null; free_days?: number | null; paid_days?: number | null; storage_charges: number }
/** Paid days: the days after the free days that this invoice charges. Saved with the invoice; for a paper from before that, worked out from its dates: from CFS IN to the last day, without the free days and the days an earlier invoice has. */
export function paidDays(c: Pick<FxCont, 'gate_in' | 'storage_from' | 'storage_to' | 'free_days' | 'paid_days'>): number | null {
  if (c.paid_days != null) return c.paid_days
  if (c.free_days == null) return null
  if (!c.gate_in || !c.storage_from || !c.storage_to) return 0
  const n = (a: string, b: string) => Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 864e5)
  return Math.max(0, n(c.gate_in, c.storage_to) + 1 - Math.max(c.free_days, n(c.gate_in, c.storage_from)))
}
export interface FxPartner { code: string; name: string; operator: string | null; address: string | null }

function cfsBox(inv: Pick<FxInvoice, 'jo_no' | 'jo_type' | 'igm_no' | 'igm_date' | 'item_no' | 'boe_no' | 'boe_date' | 'bl_no' | 'vessel' | 'line_name' | 'cha_name' | 'consignee_name' | 'item_desc'>, partner: FxPartner | undefined) {
  const j = (...p: (string | null | undefined)[]) => p.filter(Boolean).join(' · ')
  return {
    title: 'Job order and cargo',
    rows: pairs([
      ['CFS', j(partner?.code, partner?.operator)], ['Job order', j(inv.jo_no, inv.jo_type)],
      ['IGM no. / date', j(inv.igm_no, dmy(inv.igm_date), inv.item_no ? `item ${inv.item_no}` : '')], ['BE no. / date', j(inv.boe_no, dmy(inv.boe_date))],
      ['BL no.', inv.bl_no], ['Vessel', inv.vessel], ['CHA', inv.cha_name], ['Shipping line', inv.line_name], ['Consignee', inv.consignee_name], ['Cargo', inv.item_desc],
    ]),
  }
}

function contTable(conts: FxCont[], upto?: string | null): RksDoc['table'] {
  if (!conts.length) return null
  // a further storage invoice says till when storage was paid before it (Siddharth, 1 Jan 2027); a first one has no such column
  const before = conts.map((c) => (c.gate_in && c.storage_from && c.storage_from > c.gate_in && (paidDays(c) ?? 0) > 0 ? dayBefore(c.storage_from) : null)); const more = before.some(Boolean)
  return {
    title: 'Containers',
    cols: [{ label: '#', w: 16 }, { label: 'Container', w: more ? 66 : 70 }, { label: 'Size', w: 30 }, { label: 'Cargo', w: 36 }, { label: 'Scan', w: more ? 32 : 40 }, { label: 'Exam', w: more ? 48 : 52 }, { label: 'Gross wt (kg)', w: 56, right: true },
      { label: 'Gate in', w: more ? 48 : 52 }, ...(more ? [{ label: 'Paid till', w: 48 }] : []), { label: 'Storage upto', w: more ? 52 : 56 }, { label: 'Free days', w: more ? 42 : 44, right: true }, { label: 'Paid days', w: 0, right: true }],
    rows: conts.map((c, i) => [String(i + 1), c.container_no, c.size ?? '', c.cargo ?? '', c.scan_type ?? '', c.examine ?? '', c.weight != null ? Number(c.weight).toLocaleString('en-IN') : '', dmy(c.gate_in), ...(more ? [dmy(before[i])] : []), dmy(c.gate_in && !(c.storage_to && c.storage_to < c.gate_in) ? c.storage_to ?? upto : null), String(c.free_days ?? ''), String(paidDays(c) ?? '')]),
  }
}
const dayBefore = (d: string) => new Date(Date.parse(`${d.slice(0, 10)}T00:00:00Z`) - 864e5).toISOString().slice(0, 10)

/** up to this many containers print under the job order box; more get pages of their own at the end, and the box says how many of each size */
export const CONTS_ON_PAGE_1 = 10
function withConts(box: { title: string; rows: [string, string, string, string][] }, conts: FxCont[], upto?: string | null): Pick<RksDoc, 'box' | 'table' | 'annex'> {
  const t = contTable(conts, upto)
  if (conts.length <= CONTS_ON_PAGE_1) return { box, table: t }
  const m = new Map<string, number>(); conts.forEach((c) => { const k = c.size ? c.size.replace(/^(\d+)/, "$1'") : 'no size'; m.set(k, (m.get(k) ?? 0) + 1) })
  return { box: { ...box, rows: [...box.rows, ['Containers', [...m].map(([s, n]) => `${n}x${s}`).join(', '), 'Container list', 'On the last page' + (conts.length > 46 ? 's' : '')]] }, table: null, annex: t }
}

function companyBlock(c: FedrexCompany): RksDoc['company'] {
  return { legalName: c.legalName.toUpperCase(), addressLines: [c.headOffice, c.regOffice, ...(c.phone ? [`Phone: ${c.phone} · E-mail: ${c.email}`] : [])], gstin: c.gstin, pan: c.pan, cin: null, logoUrl: c.logoUrl }
}

/** A draft prints as the Proforma invoice, an issued one as the Tax invoice, a cancelled one with a CANCELLED mark. */
export function fedrexInvoiceDoc(inv: FxInvoice, lines: FxLine[], conts: FxCont[], c: FedrexCompany, partner: FxPartner | undefined): RksDoc {
  const pro = inv.status === 'draft'
  const ls = fxLines(lines, inv.gst_mode)
  const code = stateCode(inv.customer_gstin)
  const pos = inv.place_of_supply || (inv.customer_state ? `${inv.customer_state}${code ? ` (${code})` : ''}` : '')
  const taxNote = inv.gst_mode === 'intra' ? 'CGST + SGST apply' : inv.gst_mode === 'inter' ? 'IGST applies' : 'No GST'
  const no = pro ? (inv.proforma_no || inv.invoice_no) : inv.invoice_no
  const details: [string, string][] = [
    [pro ? 'Proforma no.' : 'Invoice no.', no], ['Date', dmy(inv.invoice_date)], ['Place of supply', [pos, taxNote].filter(Boolean).join(' · ')],
    ...(pro ? [] : [['Reverse charge', inv.rcm || 'No'] as [string, string], ['Proforma no.', inv.proforma_no ?? ''] as [string, string]]),
    ['Due date', dmy(inv.due_date)], ['IRN', pro ? '' : (inv.irn ?? '')],
  ]
  const ro = Number(inv.round_off ?? 0)
  const remarks = [inv.remarks].filter((x): x is string => !!x)
  return {
    title: pro ? 'PROFORMA INVOICE' : 'TAX INVOICE', sub: pro ? '' : 'Original for recipient', watermark: inv.status === 'cancelled' ? 'CANCELLED' : pro ? 'PROFORMA' : null,
    company: { ...companyBlock(c), addressLines: companyBlock(c).addressLines.map((x) => (x === c.regOffice ? x.replace(/^Registered office/, 'GST registered address') : x)) }, // the GST address stands under the head office (Siddharth, 31 Dec)
    partyLabel: 'Bill to', party: { name: inv.customer_name, address: inv.customer_address ?? '', gstin: inv.customer_gstin, state: inv.customer_state, stateCode: code },
    detailsLabel: pro ? 'Proforma details' : 'Invoice details', details: details.filter(([, v]) => v),
    docLabel: pro ? 'Proforma no.' : 'Invoice no.', docNo: no,
    note: inv.status === 'cancelled' ? 'This invoice is cancelled.' : null,
    ship: null, ...withConts(cfsBox(inv, partner), conts, inv.delivery_date),
    taxType: taxOf(inv.gst_mode), currency: 'INR', lines: ls, remarks,
    summary: fxSummary(ls),
    totals: { taxable: Number(inv.subtotal), cgst: Number(inv.cgst), sgst: Number(inv.sgst), igst: Number(inv.igst), roundOff: ro, grand: Number(inv.total) },
    totalLabel: 'Total (INR)', chip: null,
    words: words(Number(inv.total)),
    bankTitle: 'Bank details for remittance', bank: bankBox(c),
    terms: fedrexTerms(c, inv.delivery_date ?? conts.map((x) => x.storage_to ?? '').sort().pop()), footLeft: null,
    palette: FEDREX_PALETTE, logoSize: FEDREX_LOGO_SIZE,
  }
}

export interface FxNote {
  kind: 'credit' | 'debit'; note_no: string; note_date: string; status: string; reason: string; party_name: string | null; party_gstin: string | null; party_address: string | null; party_state: string | null
  place_of_supply: string | null; gst_mode: 'intra' | 'inter' | 'none'; amount: number; cgst: number; sgst: number; igst: number; total: number; remarks?: string | null
}

export function fedrexNoteDoc(n: FxNote, lines: FxLine[], against: { invoice_no: string; invoice_date: string } & Partial<FxInvoice> | null, c: FedrexCompany, partner: FxPartner | undefined): RksDoc {
  const cn = n.kind === 'credit'
  const ls = fxLines(lines, n.gst_mode)
  const code = stateCode(n.party_gstin)
  const details: [string, string][] = [[cn ? 'Credit note no.' : 'Debit note no.', n.note_no], ['Date', dmy(n.note_date)], ['Against invoice', against ? `${against.invoice_no} · ${dmy(against.invoice_date)}` : ''],
    ['Place of supply', n.place_of_supply ?? ''], ['Status', n.status === 'approved' ? 'Approved' : n.status === 'rejected' ? 'Rejected' : 'Waiting for approval']]
  return {
    title: cn ? 'CREDIT NOTE' : 'DEBIT NOTE', sub: 'Original for recipient', watermark: n.status === 'pending' ? 'DRAFT' : n.status === 'rejected' ? 'REJECTED' : null,
    company: companyBlock(c),
    partyLabel: cn ? 'Credit to' : 'Debit to', party: { name: n.party_name ?? '', address: n.party_address ?? '', gstin: n.party_gstin, state: n.party_state, stateCode: code },
    detailsLabel: cn ? 'Credit note details' : 'Debit note details', details: details.filter(([, v]) => v),
    docLabel: cn ? 'Credit note no.' : 'Debit note no.', docNo: n.note_no, note: n.reason,
    ship: null, box: against ? cfsBox({ ...against, jo_no: against.jo_no ?? null } as FxInvoice, partner) : null, table: null,
    taxType: taxOf(n.gst_mode), currency: 'INR', lines: ls, remarks: [n.remarks].filter((x): x is string => !!x), summary: fxSummary(ls),
    totals: { taxable: Number(n.amount), cgst: Number(n.cgst), sgst: Number(n.sgst), igst: Number(n.igst), roundOff: 0, grand: Number(n.total) },
    totalLabel: cn ? 'Total credit (INR)' : 'Total debit (INR)', chip: cn ? 'Credit note: reduces the amount the customer owes us' : 'Debit note: adds to the amount the customer owes us',
    words: words(Number(n.total)), bankTitle: cn ? 'How it is given' : 'Bank details for remittance', bank: cn ? `Set against ${against?.invoice_no ?? 'your account'}.` : bankBox(c),
    terms: cn ? FEDREX_CREDIT_TERMS : fedrexTerms(c), footLeft: null, palette: FEDREX_PALETTE, logoSize: FEDREX_LOGO_SIZE,
  }
}

export interface FxBill {
  bill_no: string; bill_date: string; due_date: string | null; status?: string | null; vendor_name: string; gst_mode: 'intra' | 'inter' | 'none'
  subtotal: number; cgst: number; sgst: number; igst: number; total: number; tds_section?: string | null; tds_rate?: number | null; tds_amount?: number | null; net_payable?: number | null; description?: string | null
}
export interface FxVendor { gstin: string | null; state: string | null; address?: string | null; bank_name?: string | null; bank_account?: string | null; bank_ifsc?: string | null }
export interface FxBillLine { description: string; sac: string | null; qty: number; rate: number; amount: number; gst_rate: number; container_no?: string | null }

/** Purchase invoice (vendor bill) for the internal record, RKS Purchase Invoice layout. */
export function fedrexBillDoc(b: FxBill, lines: FxBillLine[], v: FxVendor | null, jo: Pick<FxInvoice, 'jo_no' | 'bl_no' | 'igm_no' | 'vessel' | 'consignee_name' | 'cha_name'> | null, c: FedrexCompany, partner: FxPartner | undefined): RksDoc {
  const ls: RksLine[] = lines.map((l, i) => {
    const amt = r2(Number(l.amount)); const rate = b.gst_mode === 'none' ? 0 : Number(l.gst_rate ?? 18); const tax = r2((amt * rate) / 100); const half = r2(tax / 2)
    return { n: i + 1, name: l.description, sub: [l.container_no].filter((x): x is string => !!x), sac: l.sac ?? '', qty: Number(l.qty), uom: 'NOS', rate: Number(l.rate), cur: null, fcRate: 0, fx: 1, taxable: amt, gstRate: rate,
      cgst: b.gst_mode === 'intra' ? half : 0, sgst: b.gst_mode === 'intra' ? r2(tax - half) : 0, igst: b.gst_mode === 'inter' ? tax : 0, amount: r2(amt + tax) }
  })
  const code = stateCode(v?.gstin)
  const tdsAmt = Number(b.tds_amount ?? 0)
  const status = b.status === 'approved' ? 'Approved' : b.status === 'rejected' ? 'Rejected' : 'Waiting for approval'
  return {
    title: 'PURCHASE INVOICE', sub: 'Vendor bill entry, for internal record', watermark: b.status === 'rejected' ? 'REJECTED' : null,
    company: companyBlock(c),
    partyLabel: 'Bill from (vendor)', party: { name: b.vendor_name, address: v?.address ?? '', gstin: v?.gstin ?? null, state: v?.state ?? null, stateCode: code },
    detailsLabel: 'Purchase details', details: ([['Vendor inv. no.', b.bill_no], ['Bill date', dmy(b.bill_date)], ['Due date', dmy(b.due_date)], ['Status', status]] as [string, string][]).filter(([, x]) => x),
    docLabel: 'Vendor inv. no.', docNo: b.bill_no, note: b.description || null,
    ship: null, box: jo ? { title: 'Job order', rows: pairs([['CFS', partner?.code], ['Job order', jo.jo_no], ['BL no.', jo.bl_no], ['IGM no.', jo.igm_no], ['Consignee', jo.consignee_name], ['Vessel', jo.vessel]]) } : null, table: null,
    taxType: taxOf(b.gst_mode), currency: 'INR', lines: ls, remarks: [], summary: fxSummary(ls),
    totals: { taxable: Number(b.subtotal), cgst: Number(b.cgst), sgst: Number(b.sgst), igst: Number(b.igst), roundOff: 0, grand: Number(b.total) },
    totalLabel: tdsAmt > 0 ? 'Invoice total (INR)' : 'Total payable (INR)', chip: 'Purchase: amount we owe the vendor',
    tds: tdsAmt > 0 ? { label: `TDS ${b.tds_section ?? ''} (${Number(b.tds_rate ?? 0)}%)`.replace('  ', ' '), amount: tdsAmt, net: Number(b.net_payable ?? b.total - tdsAmt), netLabel: 'Net payable (INR)' } : null,
    words: words(Number(tdsAmt > 0 ? b.net_payable ?? b.total : b.total)),
    bankTitle: 'Vendor bank details for payment', bank: v?.bank_account ? [['Bank', v.bank_name ?? ''], ['Account no.', v.bank_account], ['IFSC', v.bank_ifsc ?? '']] : 'Taken from the vendor record',
    terms: ['Entered for the internal record. The bill is paid only after it is approved.', 'TDS is deducted as shown above and deposited under the section named.', 'Payment goes to the vendor bank account on the vendor record only.'], footLeft: null, palette: FEDREX_PALETTE, logoSize: FEDREX_LOGO_SIZE,
  }
}

export const FEDREX_RECEIPT_TERMS = [
  'This receipt is valid only once the payment is credited to our bank account. A cheque payment is subject to realisation.',
  'TDS shown on this receipt is accepted subject to the credit appearing in our Form 26AS. If it does not appear, that amount stays payable by the customer.',
  'This receipt covers only the Tax Invoice named above. It does not settle any other invoice or charge on the job order.',
  'Please check the details and tell us of any difference within 7 days of the receipt date.',
  'Subject to Mumbai jurisdiction.',
]

export function fedrexReceiptDoc(receiptNo: string, receiptDate: string, inv: FxInvoice & { jo_no?: string | null }, pays: { received_on: string; mode: string; reference: string | null; amount: number; tds_amount: number }[], c: FedrexCompany): RksReceipt {
  const received = r2(pays.reduce((a, p) => a + Number(p.amount), 0))
  return {
    title: 'PAYMENT RECEIPT', sub: 'Original for customer', watermark: null,
    company: companyBlock(c),
    party: { name: inv.customer_name, address: inv.customer_address ?? '', gstin: inv.customer_gstin, state: inv.customer_state, stateCode: stateCode(inv.customer_gstin) },
    receiptNo, receiptDate: dmy(receiptDate), invoiceNo: inv.invoice_no, invoiceDate: dmy(inv.invoice_date), booking: inv.jo_no ?? '', hbl: inv.bl_no ?? '', currency: 'INR',
    invoiceTotal: Number(inv.total),
    payments: pays.map((p, i) => ({ n: i + 1, date: dmy(p.received_on), mode: p.mode, reference: p.reference ?? '', amount: Number(p.amount), tds: Number(p.tds_amount) })),
    words: words(received),
    confirm: `We confirm receipt of the payments above against Tax Invoice ${inv.invoice_no} dated ${dmy(inv.invoice_date)}.`,
    terms: FEDREX_RECEIPT_TERMS, footLeft: null, logoSize: FEDREX_LOGO_SIZE, palette: FEDREX_PALETTE, refLabels: ['Job order', 'BL no.'],
  }
}

// ------------------------------------------------------------------------------------------------ papers without money: NOC and job order
export interface FxNoc {
  noc_no: string | null; noc_at: string | null; cancelled_at?: string | null; igm_no: string | null; item_no: string | null; vessel: string | null; consignee: string | null; do_no: string | null; do_date: string | null; do_validity: string | null
  line: string | null; cha: string | null; cargo_desc: string | null; ooc_no: string | null; ooc_date: string | null; bl_no: string | null; boe_no: string | null; boe_date: string | null; bl_weight: number | null; bl_packages: number | null
  remarks: string | null; prepared_by: string | null; valid_to?: string | null
}
export interface FxNocRow { container_no: string; size: string | null; ctype: string | null; vehicle_no: string | null; packages: number | null; gross_weight: number | null; cfs_in_at: string | null }
const on = (no: string | null | undefined, d: string | null | undefined) => [no, d ? `dated ${dmy(d)}` : ''].filter(Boolean).join(' ')
const kg = (n: number | null | undefined) => (n == null ? '' : Number(n).toLocaleString('en-IN'))
const plus = (a: (number | null)[]) => (a.some((x) => x != null) ? a.reduce<number>((s, x) => s + Number(x ?? 0), 0) : null)

/** NOC for gate pass: Fedrex tells the CFS that this cargo may leave. `loose` = cargo destuffed in the CFS, which leaves by packages, not by box. */
export function fedrexNocDoc(n: FxNoc, rows: FxNocRow[], o: { jo_no: string; jo_type: string; lot_no?: number | null; lot_packages?: number | null; loose?: boolean }, c: FedrexCompany, partner: FxPartner | undefined): FxPaper {
  const pk = plus(rows.map((r) => r.packages))
  return {
    title: 'NOC FOR GATE PASS', sub: o.lot_no ? `Partial delivery · lot ${o.lot_no}` : 'Full delivery', watermark: n.cancelled_at ? 'CANCELLED' : null,
    company: companyBlock(c), docNo: n.noc_no ?? '',
    left: { label: 'To the CFS', name: partner ? `${partner.code} CFS` : '', lines: [partner?.operator ?? '', partner?.address ?? ''] },
    right: { label: 'NOC details', rows: [['NOC no.', n.noc_no ?? ''], ['Date', dmy(n.noc_at)], ['Job order', [o.jo_no, o.jo_type].filter(Boolean).join(' · ')], ...(o.lot_no ? [['Lot', `${o.lot_no}${o.lot_packages != null ? ` · ${o.lot_packages} packages` : ''}`] as [string, string]] : [])] },
    box: { title: 'Cargo and customs', rows: pairs([
      ['BL no.', n.bl_no], ['IGM / item', [n.igm_no, n.item_no].filter(Boolean).join(' / ')], ['Bill of Entry', on(n.boe_no, n.boe_date)], ['Out of Charge', on(n.ooc_no, n.ooc_date)],
      ['Delivery Order', on(n.do_no, n.do_date)], ['DO valid to', dmy(n.do_validity)], ['Consignee', n.consignee], ['CHA', n.cha], ['Shipping line', n.line], ['Vessel', n.vessel],
      ['Cargo', n.cargo_desc], ['On the BL', [n.bl_packages != null ? `${n.bl_packages} packages` : '', n.bl_weight != null ? `${kg(n.bl_weight)} kg gross` : ''].filter(Boolean).join(', ')]]) },
    table: { title: o.loose ? 'Containers the cargo came in' : 'Containers', cols: [{ label: '#', w: 4 }, { label: 'Container', w: 19 }, { label: 'Size', w: 9 }, { label: 'Vehicle no.', w: 19 }, { label: 'CFS IN', w: 14 }, { label: 'Packages', w: 13, right: true }, { label: 'Gross weight (kg)', w: 18, right: true }],
      rows: rows.map((r, i) => [String(i + 1), r.container_no, r.size ?? '', o.loose ? '' : r.vehicle_no ?? '', dmy(r.cfs_in_at), r.packages != null ? String(r.packages) : '', kg(r.gross_weight)]),
      total: rows.length > 1 ? ['', `${rows.length} containers`, '', '', '', pk != null ? String(pk) : '', kg(plus(rows.map((r) => r.gross_weight)))] : null },
    text: [`We have no objection to the ${o.loose ? `delivery of ${o.lot_packages != null ? `${o.lot_packages} packages` : 'the cargo'} destuffed from the container${rows.length === 1 ? '' : 's'}` : `gate pass for the container${rows.length === 1 ? '' : 's'}`} above, against the papers named here.`, ...(n.remarks ? [`Remarks: ${n.remarks}`] : [])],
    sign: [`For ${c.legalName}${n.prepared_by ? ` (prepared by ${n.prepared_by})` : ''}`, 'CFS executive', 'Customs officer', 'Received by (CHA or driver), name and date'],
    terms: ['Valid only up to the DO date above, for the containers and cargo named here.', 'The gate pass is given by the CFS after it has checked the papers in original.'],
    palette: FEDREX_PALETTE, logoSize: FEDREX_LOGO_SIZE,
  }
}

/** Whom the DRT letter goes to, as on every one of Fedrex's own letters. */
const CONCOR = ['CONTAINER CORPORATION OF INDIA LIMITED,', 'CONTAINER FREIGHT STATION, DRONAGIRI RAIL', 'TERMINALS, SECTOR-2, PLOT NO. 33,34,35', 'NAVI MUMBAI - 400707']
/** NOC to DRT: the letter to CONCOR in Fedrex's own words (Sandesh, 27 Dec 2026). A TYPE column comes only when a box is not a plain one, as in the file. */
export function fedrexDrtNoc(n: FxNoc, rows: (FxNocRow & { cargo?: string | null })[], o: { jo_type: string; destuff: boolean; lot_no?: number | null; lot_packages?: number | null }, c: FedrexCompany): FxLetter {
  const kind = (r: FxNocRow & { cargo?: string | null }) => (r.cargo && !/^general$/i.test(r.cargo) ? r.cargo.toUpperCase() : (/(RF|OT|FR|TK)$/i.exec(r.size ?? '')?.[1] ?? '').toUpperCase())
  const typed = rows.some(kind); const day = dmy(n.valid_to)
  return {
    title: 'NOC', docNo: n.noc_no ?? '', watermark: n.cancelled_at ? 'CANCELLED' : null,
    company: c.phone ? companyBlock(c) : { ...companyBlock(c), addressLines: [c.headOffice, c.regOffice, `E-mail: ${c.email}`] }, palette: FEDREX_PALETTE, logoSize: FEDREX_LOGO_SIZE,
    date: dmy(n.noc_at), to: CONCOR, subject: { bl: n.bl_no ?? '', boxes: sizeCount(rows).join(' & '), how: o.destuff ? 'Destuff' : 'Loaded' },
    customer: o.jo_type === 'DPD' ? 'DPD CUSTOMER' : o.jo_type === 'Non-DPD' ? 'NON DPD CUSTOMER' : null,
    facts: [['Consignee', n.consignee ?? ''], ['CHA', n.cha ?? ''], ['BOE NO', [n.boe_no, n.boe_date ? `Date: ${dmy(n.boe_date)}` : ''].filter(Boolean).join('     ')], ...(o.lot_no ? [['Lot', `${o.lot_no}${o.lot_packages != null ? `, ${o.lot_packages} packages` : ''}`] as [string, string]] : [])],
    body: ['With reference to the above subject, we request you to please release above shipment to CHA or Consignee', 'Please Release the below container number against subject BL'],
    validTo: day, time: '23.55hrs', ask: 'Please allow gate pass till',
    cols: ['SR NO', 'CONTAINER NO', 'CONT SIZE', ...(typed ? ['TYPE'] : [])], rows: rows.map((r, i) => [String(i + 1), r.container_no, (r.size ?? '').match(/^\d+/)?.[0].concat("'") ?? '', ...(typed ? [kind(r) || 'GEN'] : [])]), prepared: n.prepared_by,
  }
}

export interface FxJob {
  jo_no: string; jo_type: string; source: string; created_at: string; bl_no: string | null; edi_ref: string | null; igm_no: string | null; igm_date: string | null; item_no: string | null; line: string | null; vessel: string | null; voyage: string | null; eta: string | null
  customer_name: string | null; consignee: string | null; cha: string | null; port_of_loading: string | null; port_of_discharge: string | null; cargo_desc: string | null; packages: number | null; weight: number | null; delivery_type: string | null; delivery: string
}
export interface FxJobBox { container_no: string; size: string | null; cargo: string | null; seal_no: string | null; packages: number | null; weight: number | null; delivery_type: string | null }

/** The job order Fedrex sends the CFS: which boxes to move from the port, whose they are and how they will be delivered. No price on it. */
export function fedrexJobOrderDoc(j: FxJob, boxes: FxJobBox[], c: FedrexCompany, partner: FxPartner | undefined, preparedBy: string | null): FxPaper {
  const how = (t: string | null) => (t === 'destuff' ? 'Destuff in CFS' : t === 'loaded' ? 'Loaded' : '')
  const big = boxes.filter((b) => /^4/.test(b.size ?? '')).length
  const hows = boxes.map((b) => how(b.delivery_type ?? j.delivery_type)); const mixed = new Set(hows).size > 1
  return {
    title: 'JOB ORDER', sub: j.jo_type === 'Enbloc' ? 'Enbloc movement, port to CFS' : `${j.jo_type} movement, port to CFS`, watermark: null, company: companyBlock(c), docNo: j.jo_no,
    left: { label: 'To the CFS', name: partner ? `${partner.code} CFS` : '', lines: [partner?.operator ?? '', partner?.address ?? ''] },
    right: { label: 'Job order details', rows: [['Job order no.', j.jo_no], ['Date', dmy(j.created_at)], [j.bl_no ? 'BL no.' : 'EDI ref.', j.bl_no || j.edi_ref || ''], ['Containers', boxes.length ? `${sizeCount(boxes).join(', ')} · ${boxes.length + big} TEU` : ''], ['Delivery', [mixed ? 'See the list' : hows[0] ?? how(j.delivery_type), j.delivery === 'partial' ? 'in lots' : 'in full'].filter(Boolean).join(', ')]] },
    box: { title: 'Shipment', rows: pairs([
      ['Vessel / voyage', [j.vessel, j.voyage].filter(Boolean).join(' / ')], ['ETA', dmy(j.eta)], ['IGM no. / date', on(j.igm_no, j.igm_date)], ['Item no.', j.item_no], ['Port of loading', j.port_of_loading], ['Terminal', j.port_of_discharge],
      ['Shipping line', j.line], ['Consignee', j.consignee], ['CHA', j.cha], ['Cargo', j.cargo_desc], ['Packages', j.packages != null ? String(j.packages) : ''], ['Gross weight', j.weight != null ? `${kg(j.weight)} kg` : '']]) },
    table: { title: 'Containers', cols: [{ label: '#', w: 4 }, { label: 'Container', w: 19 }, { label: 'Size', w: 9 }, { label: 'Cargo', w: 16 }, { label: 'Seal no.', w: 15 }, { label: 'Packages', w: 11, right: true }, { label: 'Gross weight (kg)', w: 15, right: true }, { label: 'Delivery', w: 15 }],
      rows: boxes.map((b, i) => [String(i + 1), b.container_no, b.size ?? '', b.cargo ?? '', b.seal_no ?? '', b.packages != null ? String(b.packages) : '', kg(b.weight), mixed ? hows[i] : '']),
      total: boxes.length > 1 ? ['', `${boxes.length} containers`, '', '', '', String(plus(boxes.map((b) => b.packages)) ?? ''), kg(plus(boxes.map((b) => b.weight))), ''] : null },
    text: ['Please move the containers above from the port to your CFS and confirm the CFS IN date and weight of each. Tell us at once of any damage, seal difference or customs hold.'],
    sign: [`For ${c.legalName}${preparedBy ? ` (prepared by ${preparedBy})` : ''}`, `For ${partner?.code ?? 'the'} CFS, received by, name and date`], terms: [], palette: FEDREX_PALETTE, logoSize: FEDREX_LOGO_SIZE,
  }
}

/** The 30, 60 and 90 day notice for a box that stays in the CFS (Sandesh, 27 Dec 2026: "notices to importer and line at 30/60/90 days"). */
export function fedrexNoticeDoc(n: { stage: number; date: string; to: { label: string; name: string; lines: string[] }; by: string | null }, j: Pick<FxJob, 'jo_no' | 'bl_no' | 'edi_ref' | 'igm_no' | 'igm_date' | 'item_no' | 'vessel' | 'voyage' | 'consignee' | 'cha' | 'line' | 'cargo_desc'>, rows: { container_no: string; size: string | null; cfs_in_date: string | null; day: number; packages: number | null; weight: number | null }[], c: FedrexCompany, partner: FxPartner | undefined): FxPaper {
  const one = rows.length === 1; const nth = n.stage === 30 ? 'First' : n.stage === 60 ? 'Second' : 'Final'
  return {
    title: 'NOTICE: CARGO NOT CLEARED', sub: `${nth} notice, ${n.stage} days in the CFS`, watermark: null, company: companyBlock(c), docNo: `${j.jo_no}/N${n.stage}`,
    left: { label: n.to.label, name: n.to.name, lines: n.to.lines },
    right: { label: 'Notice details', rows: [['Notice no.', `${j.jo_no}/N${n.stage}`], ['Date', dmy(n.date)], ['CFS', [partner ? `${partner.code} CFS` : '', partner?.address].filter(Boolean).join(', ')], ['Containers', sizeCount(rows).join(', ')]] },
    box: { title: 'Shipment', rows: pairs([['BL no.', j.bl_no || j.edi_ref], ['IGM / item', [on(j.igm_no, j.igm_date), j.item_no].filter(Boolean).join(' / ')], ['Consignee', j.consignee], ['CHA', j.cha], ['Shipping line', j.line], ['Vessel / voyage', [j.vessel, j.voyage].filter(Boolean).join(' / ')], ['Cargo', j.cargo_desc]]) },
    table: { title: 'Containers', cols: [{ label: '#', w: 4 }, { label: 'Container', w: 22 }, { label: 'Size', w: 10 }, { label: 'CFS IN', w: 16 }, { label: 'Day of stay', w: 14, right: true }, { label: 'Packages', w: 14, right: true }, { label: 'Gross weight (kg)', w: 17, right: true }],
      rows: rows.map((r, i) => [String(i + 1), r.container_no, r.size ?? '', dmy(r.cfs_in_date), String(r.day), r.packages != null ? String(r.packages) : '', kg(r.weight)]), total: null },
    text: [`The container${one ? '' : 's'} above ${one ? 'is' : 'are'} lying in the CFS and ${one ? 'has' : 'have'} not been cleared and taken delivery of. Please file the Bill of Entry if it is not filed, pay the duty and the CFS charges, and take delivery within 7 days of this notice.`,
      'Storage and other charges go on until the day of delivery.',
      'Under section 48 of the Customs Act, 1962, goods that are not cleared within 30 days of unloading may be sold after notice to the importer and with the permission of the proper officer.',
      ...(n.stage === 90 ? ['This is our final notice. If we do not hear from you, the case goes to Customs for disposal of the cargo, and the charges stay payable.'] : [])],
    sign: [`For ${c.legalName}${n.by ? ` (prepared by ${n.by})` : ''}`], terms: ['If the cargo has been cleared in the meantime, please send us the papers and ignore this notice.'], palette: FEDREX_PALETTE, logoSize: FEDREX_LOGO_SIZE,
  }
}

const money2 = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** Receipt for an advance or deposit, or the voucher for money given back. It is no tax invoice and says so. */
export function fedrexAdvanceDoc(a: Advance, of: string | null, cust: { gstin: string | null; address: string | null } | null, c: FedrexCompany): FxPaper {
  const back = a.kind === 'refund'; const amount = Number(a.amount)
  return {
    title: back ? 'REFUND VOUCHER' : a.kind === 'deposit' ? 'DEPOSIT RECEIPT' : 'ADVANCE RECEIPT', sub: 'Original for customer', watermark: a.voided_at ? 'VOID' : null, company: companyBlock(c), docNo: a.adv_no,
    left: { label: back ? 'Paid to' : 'Received from', name: a.customer_name, lines: [cust?.address ?? '', cust?.gstin ? `GSTIN ${cust.gstin}` : ''].filter(Boolean) },
    right: { label: back ? 'Voucher details' : 'Receipt details', rows: [[back ? 'Voucher no.' : 'Receipt no.', a.adv_no], ['Date', dmy(a.received_on)], ['Given back from', of ?? ''], ['Mode', a.mode], ['UTR / reference', a.reference], ['Note', a.note ?? '']] },
    box: null,
    table: { title: 'Amount', cols: [{ label: 'Description', w: 70 }, { label: 'Amount (INR)', w: 30, right: true }], rows: [[back ? `Refund of ${of ?? 'advance'}` : a.kind === 'deposit' ? 'Deposit for CFS services' : 'Advance for CFS services', money2(amount)]], total: null },
    text: [`Amount in words: ${words(amount)}`, back ? 'The amount above was paid back from the advance or deposit named here.' : 'The amount above is kept for this customer and will be set against its invoices. What is not used is given back on request.'],
    sign: back ? [`For ${c.legalName}`, 'Received by, name and date'] : [], terms: ['This is not a tax invoice.', ...(back ? [] : ['Valid only once the payment is credited to our bank account.']), 'Subject to Mumbai jurisdiction.', ...(back ? [] : [SYSTEM_MADE])], palette: FEDREX_PALETTE, logoSize: FEDREX_LOGO_SIZE,
  }
}

/** Statement of account from a customer's ledger, written for the customer. */
export function fedrexLedgerDoc(l: { name: string; gstin: string | null; from: string; to: string; opening: string; rows: string[][]; debit: string; credit: string; closing: string; meaning: string }, c: FedrexCompany): FxPaper {
  return {
    title: 'STATEMENT OF ACCOUNT', sub: 'All amounts in INR', watermark: null, company: companyBlock(c), docNo: l.name,
    left: { label: 'Customer', name: l.name, lines: l.gstin ? [`GSTIN ${l.gstin}`] : [] },
    right: { label: 'Statement details', rows: [['Period', `${dmy(l.from)} to ${dmy(l.to)}`], ['Closing balance', l.closing]], strong: l.closing },
    box: null,
    table: { title: 'Entries', cols: [{ label: 'Date', w: 11 }, { label: 'Type', w: 13 }, { label: 'Reference', w: 20 }, { label: 'Details', w: 20 }, { label: 'Debit', w: 11, right: true }, { label: 'Credit', w: 11, right: true }, { label: 'Balance', w: 14, right: true }],
      rows: [['', '', 'Opening balance', '', '', '', l.opening], ...l.rows], total: ['', '', 'Closing balance', '', l.debit, l.credit, l.closing] },
    text: [l.meaning, 'Dr: amount payable to us. Cr: money we hold for the customer.'],
    sign: [], terms: ['Please tell us within 7 days if anything here differs from your books.', 'Subject to Mumbai jurisdiction.', SYSTEM_MADE], palette: FEDREX_PALETTE, logoSize: FEDREX_LOGO_SIZE,
  }
}
