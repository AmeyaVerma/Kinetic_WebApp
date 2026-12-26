/**
 * Files for Zoho Books' own Import (Settings > Zoho): sales invoices, credit notes and bills, one row per line, with the column names Zoho matches by itself.
 * Nothing is sent to Zoho from here; the person downloads the file and imports it there. Pure.
 */
export interface ZInv { id: string; invoice_no: string; proforma_no: string | null; invoice_date: string; due_date?: string | null; customer_name: string; customer_gstin: string | null; place_of_supply: string | null; gst_mode: string; bl_no: string | null; jo_no?: string | null }
export interface ZLine { description: string; sac: string | null; qty: number; rate: number; amount: number; gst_rate?: number | null; container_no?: string | null }
export interface ZBill { id: string; bill_no: string; bill_date: string; due_date: string | null; vendor_name: string; vendor_gstin: string | null; gst_mode: string; jo_no?: string | null; tds_section?: string | null; tds_amount?: number | null }
type Cell = string | number
/** 2-digit GST state code to the short code Zoho wants as Place of Supply */
const ST: Record<string, string> = { '01': 'JK', '02': 'HP', '03': 'PB', '04': 'CH', '05': 'UK', '06': 'HR', '07': 'DL', '08': 'RJ', '09': 'UP', '10': 'BR', '11': 'SK', '12': 'AR', '13': 'NL', '14': 'MN', '15': 'MZ', '16': 'TR', '17': 'ML', '18': 'AS', '19': 'WB', '20': 'JH', '21': 'OD', '22': 'CG', '23': 'MP', '24': 'GJ', '26': 'DN', '27': 'MH', '29': 'KA', '30': 'GA', '31': 'LD', '32': 'KL', '33': 'TN', '34': 'PY', '35': 'AN', '36': 'TS', '37': 'AP', '38': 'LA' }
export const zohoState = (gstin: string | null | undefined, place?: string | null) => ST[(place?.match(/\((\d{2})\)/)?.[1] ?? gstin?.slice(0, 2)) ?? ''] ?? 'MH'
const tax = (mode: string, rate: number): [string, Cell, string] => (mode === 'none' || !rate ? ['', '', ''] : mode === 'inter' ? [`IGST${rate}`, rate, 'ItemAmount'] : [`GST${rate}`, rate, 'Tax Group'])

export const ZOHO_INVOICE = ['Invoice Number', 'Invoice Date', 'Due Date', 'Invoice Status', 'Customer Name', 'GST Treatment', 'GST Identification Number (GSTIN)', 'Place of Supply', 'PurchaseOrder', 'Item Name', 'Item Desc', 'HSN/SAC', 'Quantity', 'Item Price', 'Item Tax', 'Item Tax %', 'Item Tax Type', 'Currency Code', 'Notes']
export const zohoInvoices = (list: { inv: ZInv; lines: ZLine[] }[]): Cell[][] => list.flatMap(({ inv: i, lines }) => lines.map((l): Cell[] => {
  const [t, r, k] = tax(i.gst_mode, Number(l.gst_rate ?? 18))
  return [i.invoice_no, i.invoice_date, i.due_date ?? i.invoice_date, 'Draft', i.customer_name, i.customer_gstin ? 'business_gst' : 'business_none', i.customer_gstin ?? '', zohoState(i.customer_gstin, i.place_of_supply), i.bl_no ?? '', l.description, l.container_no ?? '', l.sac ?? '', Number(l.qty), Number(l.rate), t, r, k, 'INR', [i.jo_no && `Job order ${i.jo_no}`, i.proforma_no && `Proforma ${i.proforma_no}`].filter(Boolean).join(', ')]
}))
export const ZOHO_CREDIT = ['Credit Note Number', 'Credit Note Date', 'Credit Note Status', 'Customer Name', 'GST Treatment', 'GST Identification Number (GSTIN)', 'Place of Supply', 'Associated Invoice Number', 'Associated Invoice Date', 'Reason', 'Item Name', 'HSN/SAC', 'Quantity', 'Item Price', 'Item Tax', 'Item Tax %', 'Item Tax Type', 'Currency Code']
export const zohoCredits = (list: { note_no: string; note_date: string; reason: string | null; inv: ZInv; lines: ZLine[] }[]): Cell[][] => list.flatMap(({ inv: i, lines, ...n }) => lines.map((l): Cell[] => {
  const [t, r, k] = tax(i.gst_mode, Number(l.gst_rate ?? 18))
  return [n.note_no, n.note_date, 'Draft', i.customer_name, i.customer_gstin ? 'business_gst' : 'business_none', i.customer_gstin ?? '', zohoState(i.customer_gstin, i.place_of_supply), i.invoice_no, i.invoice_date, n.reason ?? '', l.description, l.sac ?? '', Number(l.qty), Number(l.rate), t, r, k, 'INR']
}))
export const ZOHO_BILL = ['Bill Number', 'Bill Date', 'Due Date', 'Bill Status', 'Vendor Name', 'GST Treatment', 'GST Identification Number (GSTIN)', 'Source of Supply', 'Destination of Supply', 'Item Name', 'Description', 'HSN/SAC', 'Quantity', 'Rate', 'Tax Name', 'Tax Percentage', 'Tax Type', 'Currency Code', 'Vendor Notes']
export const zohoBills = (list: { bill: ZBill; lines: ZLine[] }[]): Cell[][] => list.flatMap(({ bill: b, lines }) => lines.map((l): Cell[] => {
  const [t, r, k] = tax(b.gst_mode, Number(l.gst_rate ?? 18))
  return [b.bill_no, b.bill_date, b.due_date ?? b.bill_date, 'Draft', b.vendor_name, b.vendor_gstin ? 'business_gst' : 'business_none', b.vendor_gstin ?? '', zohoState(b.vendor_gstin), 'MH', l.description, l.container_no ?? '', l.sac ?? '', Number(l.qty), Number(l.rate), t, r, k, 'INR', [b.jo_no && `Job order ${b.jo_no}`, b.tds_amount && `TDS ${b.tds_section ?? ''} ${b.tds_amount}`].filter(Boolean).join(', ')]
}))
