// Renders the invoice PDF for the sample data of RKS_invoice_format_SAMPLE.pdf, so it can be laid over the reference
// (docs/invoicing/sample_invoice_reference_300dpi.png) and checked position for position.
//
//   npx rolldown scripts/render-invoice-sample.tsx --format cjs --platform node --file <out>.cjs -e react -e @react-pdf/renderer
//   node <out>.cjs <output.pdf> [tax|proforma|cgst|export|usd]
import { readFileSync } from 'node:fs'
import { renderToFile, Font } from '@react-pdf/renderer'
import { createElement } from 'react'
import { InvoiceDocument } from '../src/lib/pdf/templates/InvoiceDocument'
import { summaryByRate, amountInWords, type EditorLine } from '../src/lib/invoiceCalc'
import type { InvoiceSnapshot } from '../src/lib/pdf/invoiceSnapshot'

const out = process.argv[2] ?? 'invoice-sample.pdf'
const variant = process.argv[3] ?? 'tax'

const l = (n: number, name: string, sac: string, qty: number, rate: number, g: number): EditorLine => ({ key: String(n), itemId: null, name, sac, narration: '', qty, uom: 'NOS', currency: 'INR', exRate: 1, rate, discount: 0, gstRate: g, source: 'typed', validTo: null })
const edit = [l(1, 'Ocean Freight Charges', '996521', 1, 85000, 5), l(2, 'Local Terminal Handling Charges', '996711', 5, 22000, 18), l(3, 'Delivery Order Charges', '996813', 1, 7500, 18)]

const taxType = variant === 'cgst' ? 'CGST_SGST' : variant === 'export' ? 'ZERO_RATED_LUT' : 'IGST'
const lines = edit.map((e, i) => {
  const taxable = e.qty * e.rate
  const g = taxType === 'ZERO_RATED_LUT' ? 0 : e.gstRate
  const igst = taxType === 'IGST' ? (taxable * g) / 100 : 0
  const cg = taxType === 'CGST_SGST' ? (taxable * g) / 200 : 0
  return { n: i + 1, name: e.name, narration: null, original: variant === 'usd' && i === 0 ? 'USD 1,000.00 @ 85' : null, sac: e.sac ?? '', qty: e.qty, uom: 'NOS', rate: e.rate, taxable, gstRate: e.gstRate, igst, cgst: cg, sgst: cg, tax: igst + cg * 2, amount: taxable + igst + cg * 2 }
})
const sum = (k: 'taxable' | 'igst' | 'cgst' | 'sgst') => lines.reduce((a, x) => a + x[k], 0)
const grand = sum('taxable') + sum('igst') + sum('cgst') + sum('sgst')

const snap: InvoiceSnapshot = {
  title: variant === 'proforma' ? 'PROFORMA INVOICE' : 'TAX INVOICE',
  proforma: variant === 'proforma',
  company: {
    legalName: 'RKS GLOBAL LOGISTICS PRIVATE LIMITED',
    addressLines: ['Shop No. 221, 2nd Floor, Ecstasy City of Joy Business Park, Ashok Nagar,', 'Mulund West, Mumbai, Maharashtra 400080'],
    gstin: '27AAOCR7670N1ZE', pan: 'AAOCR7670N', logoUrl: process.env.INVOICE_LOGO ? 'data:image/png;base64,' + readFileSync(process.env.INVOICE_LOGO).toString('base64') : null,
    bank: { beneficiary: 'RKS GLOBAL LOGISTICS PRIVATE LIMITED', bank: 'ICICI BANK', account: '480705000286', ifsc: 'ICIC0004807' },
    terms: [
      'Payment should be immediate or as otherwise specifically agreed.',
      'Payment should be made by DD/PO/Cheque/TT in favour of "RKS GLOBAL LOGISTICS PRIVATE LIMITED". If a cheque is dishonoured for any reason whatsoever, the customer shall make the payment immediately along with bank charges.',
      'If the invoice is not paid within payment terms, interest @18% p.a. will be charged from the date of invoice.',
      'Documents and Delivery Order are released only after payment, unless approved by management.',
      'Damage coverage scheme is optional for dock destuff boxes.',
      'Subject to Mumbai jurisdiction.',
      'This is a computer-generated invoice and does not require a signature.',
    ],
  },
  billTo: { name: 'Sample Customer Pvt Ltd', address: 'Plot 12, Sample Industrial Estate, Ahmedabad, Gujarat 380001', gstin: '24AAAAA0000A1Z5', state: 'Gujarat', stateCode: '24' },
  details: { number: variant === 'proforma' ? 'ERP-0098' : 'SAMPLE (Zoho number after linking)', date: '27 Nov 2026', placeOfSupply: 'Gujarat (24) · IGST applies', booking: 'RKS-FF-0000 (sample)', against: null },
  shipment: { mode: 'Sea FCL · Import', origin: 'Sample port', containers: '2 × 40HC', blAwb: 'HBL-SAMPLE-001', destination: 'Nhava Sheva', vesselVoyage: 'Sample vessel / 001' },
  taxType, currency: variant === 'usd' ? 'USD' : 'INR', exchangeRate: variant === 'usd' ? 85 : null, lut: 'AD000000000000X',
  lines,
  summary: summaryByRate(edit, 'INR', taxType),
  totals: { taxable: sum('taxable'), igst: sum('igst'), cgst: sum('cgst'), sgst: sum('sgst'), roundOff: 0, grand },
  words: amountInWords(grand),
}

Font.registerHyphenationCallback((word) => [word])
const inter = process.env.INTER === '1'
if (inter) Font.register({ family: 'Inter', fonts: [{ src: 'public/fonts/Inter-Regular.woff', fontWeight: 400 }, { src: 'public/fonts/Inter-Bold.woff', fontWeight: 700 }, { src: 'public/fonts/Inter-ExtraBold.woff', fontWeight: 800 }] })
await renderToFile(createElement(InvoiceDocument, { s: snap, f: inter ? { reg: 'Inter', bold: 'Inter', extra: 'Inter', inter: true } : { reg: 'Helvetica', bold: 'Helvetica-Bold', extra: 'Helvetica-Bold', inter: false } }) as never, out)
console.log('wrote', out)
