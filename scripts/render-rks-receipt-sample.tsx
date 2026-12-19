// Renders two RKS Payment Receipt samples (Ameya, 19 Dec 2026) with the figures of Tax Invoice RKS2627059 as on the live database.
// Dev tool only.
//   npx rolldown scripts/render-rks-receipt-sample.tsx --format cjs --platform node --file <out>.cjs -e react -e @react-pdf/renderer
//   node <out>.cjs <outdir>
import { renderToFile, Font } from '@react-pdf/renderer'
import { createElement } from 'react'
import { RksReceiptDocument, type RksReceipt } from '../src/lib/pdf/templates/RksReceiptDocument'
import { amountInWords } from '../src/lib/invoiceCalc'

const dir = process.argv[2] ?? '.'
const fontDir = process.cwd().replace(/\\/g, '/') + '/public/fonts/'
Font.register({ family: 'Inter', fonts: [{ src: fontDir + 'Inter-Regular.woff', fontWeight: 400 }, { src: fontDir + 'Inter-Bold.woff', fontWeight: 700 }, { src: fontDir + 'Inter-ExtraBold.woff', fontWeight: 800 }] })
Font.registerHyphenationCallback((w) => [w])
const fonts = { reg: 'Inter', bold: 'Inter', extra: 'Inter', inter: true }

const terms = [
  'This receipt is valid only once the payment is credited to our bank account. A cheque payment is subject to realisation.',
  'TDS shown on this receipt is accepted subject to the credit appearing in our Form 26AS. If it does not appear, that amount stays payable by the customer.',
  'This receipt covers only the Tax Invoice named above. It does not settle any other invoice or charge on the booking.',
  'Please check the details and tell us of any difference within 7 days of the receipt date.',
  'Subject to Mumbai jurisdiction.',
]
const base: Omit<RksReceipt, 'payments' | 'words' | 'confirm'> = {
  terms,
  title: 'PAYMENT RECEIPT', sub: 'Original for customer', watermark: 'SAMPLE',
  company: { legalName: 'RKS GLOBAL LOGISTICS PRIVATE LIMITED', addressLines: ['Shop No. 221, 2nd Floor, Ecstasy City of Joy Business Park, Ashok Nagar,', 'Mulund West, Mumbai, Maharashtra 400080'], gstin: '27AAOCR7670N1ZE', pan: 'AAOCR7670N', cin: 'U52292MH2025PTC451016', logoUrl: null },
  logoPlaceholder: true,
  party: { name: 'NITCO LTD', address: 'SILVASSA, DADRA AND NAGARHAVELI 396230', gstin: '26AAACN1674N1Z6', state: 'Dadra and Nagar Haveli and Daman and Diu', stateCode: '26' },
  receiptNo: 'RKSR2627001', receiptDate: '19/12/2026', invoiceNo: 'RKS2627059', invoiceDate: '19/12/2026', booking: 'RKSF2627000008', hbl: 'GNW2601625EXY',
  currency: 'INR', invoiceTotal: 10915, footLeft: 'Made in ShippingDesk',
}
const confirm = (amt: string) => `We confirm receipt of ${amt} against Tax Invoice RKS2627059 dated 19/12/2026.`

// 1: exactly as recorded on the live database (one payment, entered as paid before ShippingDesk)
const a: RksReceipt = { ...base, payments: [{ n: 1, date: '19/12/2026', mode: 'Other', reference: 'PAID BEFORE SHIPPINGDESK', amount: 10915, tds: 0 }], words: amountInWords(10915, 'INR'), confirm: confirm('INR 10,915.00') }
// 2: the same invoice paid by bank transfer with 2% TDS cut on the taxable amount (9,250.17), example UTR
const b: RksReceipt = { ...base, receiptNo: 'RKSR2627002', payments: [{ n: 1, date: '18/12/2026', mode: 'Bank transfer', reference: 'ICIC0000000000 (example UTR)', amount: 10730, tds: 185 }], words: amountInWords(10730, 'INR'), confirm: confirm('INR 10,730.00 and TDS of INR 185.00') }

void (async () => {
  await renderToFile(createElement(RksReceiptDocument, { d: a, f: fonts }) as never, `${dir}/receipt-sample-1-as-recorded.pdf`)
await renderToFile(createElement(RksReceiptDocument, { d: b, f: fonts }) as never, `${dir}/receipt-sample-2-with-tds.pdf`)
  console.log('ok')
})()
