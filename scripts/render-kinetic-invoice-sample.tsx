// Renders Kinetic Line's Tax invoice, Proforma, Credit note and Debit note on the RKS invoice format, short and long, with
// obviously sample parties and lines. Company identity is Kinetic's own (Company settings). Bank details are left to the
// app, which prints the ones saved in Company settings; here the box shows the line it prints when they are hidden.
// Dev tool only.
//
//   npx rolldown scripts/render-kinetic-invoice-sample.tsx --format cjs --platform node --file <tmp>/inv.cjs -e react -e @react-pdf/renderer
//   NODE_PATH=node_modules node <tmp>/inv.cjs <outdir>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { Font } from '@react-pdf/renderer'
import { rksPdfBlob, type RksDoc, type RksLine } from '../src/lib/pdf/templates/RksDocument'
import { summaryOf } from '../src/lib/pdf/rksDoc'
import { KL_COMPANY, LONG, SHORT, boxes } from './kineticSampleData'

const dir = process.argv[2] ?? '.'
mkdirSync(dir, { recursive: true })
Font.registerHyphenationCallback((w) => [w])
Font.register({ family: 'Inter', fonts: [{ src: 'public/fonts/Inter-Regular.woff', fontWeight: 400 }, { src: 'public/fonts/Inter-Bold.woff', fontWeight: 700 }, { src: 'public/fonts/Inter-ExtraBold.woff', fontWeight: 800 }] })
const f = { reg: 'Inter', bold: 'Inter', extra: 'Inter', inter: true }
const logo = 'data:image/png;base64,' + readFileSync('public/brand/kinetic-line.png').toString('base64')
const r2 = (n: number) => Math.round(n * 100) / 100

const CHARGES = ['Ocean freight (sample)', 'Terminal handling charges (sample)', 'Documentation charges (sample)', 'BL fee (sample)', 'Seal charges (sample)',
  'Equipment management fee (sample)', 'Detention charges (sample)', 'Survey charges (sample)', 'Cleaning charges (sample)', 'Agency fee (sample)']

function lines(n: number, usd: boolean): RksLine[] {
  return Array.from({ length: n }, (_, i) => {
    const fx = 84.5
    const fcRate = 100 + i * 25
    const rate = usd && i % 3 === 0 ? r2(fcRate * fx) : 1500 + i * 250
    const qty = 1 + (i % 4)
    const taxable = r2(rate * qty)
    const g = 18
    return { n: i + 1, name: CHARGES[i % CHARGES.length], sub: i % 5 === 4 ? ['Sample narration for this line, long enough to wrap on a narrow column'] : [], sac: '996521', qty, uom: 'CTR',
      rate, cur: usd && i % 3 === 0 ? 'USD' : null, fcRate: usd && i % 3 === 0 ? fcRate : 0, fx: usd && i % 3 === 0 ? fx : 1,
      taxable, gstRate: g, cgst: r2(taxable * 0.09), sgst: r2(taxable * 0.09), igst: 0, amount: r2(taxable * 1.18) }
  })
}

function doc(kind: 'TAX INVOICE' | 'PROFORMA INVOICE' | 'CREDIT NOTE' | 'DEBIT NOTE', long: boolean): RksDoc {
  const P = long ? LONG : SHORT
  const ls = lines(long ? 40 : 3, true)
  const cn = kind === 'CREDIT NOTE'; const dn = kind === 'DEBIT NOTE'
  const t = ls.reduce((a, l) => ({ taxable: a.taxable + l.taxable, cgst: a.cgst + l.cgst, sgst: a.sgst + l.sgst }), { taxable: 0, cgst: 0, sgst: 0 })
  const exact = r2(t.taxable + t.cgst + t.sgst); const grand = Math.round(exact)
  const no = long ? 'SAMPLE-KL2627999' : 'SAMPLE-KL2627001'
  return {
    title: kind, sub: 'Original for recipient', watermark: kind === 'PROFORMA INVOICE' ? 'PROFORMA' : 'SAMPLE',
    company: { legalName: KL_COMPANY.legalName, addressLines: KL_COMPANY.invoiceAddress.split('\n'), gstin: KL_COMPANY.gstin, pan: KL_COMPANY.pan, cin: KL_COMPANY.cin, logoUrl: logo },
    partyLabel: cn ? 'Credit to' : dn ? 'Debit to' : 'Bill to',
    party: { name: P.shipper.name, address: P.shipper.address, gstin: P.shipper.gstin, state: 'Maharashtra', stateCode: '27' },
    detailsLabel: cn ? 'Credit note details' : dn ? 'Debit note details' : 'Invoice details',
    details: [[cn ? 'Credit note no.' : dn ? 'Debit note no.' : 'Invoice no.', no], ['Date', '17-12-2026'], ...(cn || dn ? [['Against invoice', 'SAMPLE-KL2627000 · 10-12-2026'] as [string, string]] : []), ['Place of supply', 'Maharashtra (27)'], ['Booking', long ? 'SAMPLE-KLB2627000999' : 'SAMPLE-KLB2627000001']],
    docLabel: cn ? 'Credit note no.' : dn ? 'Debit note no.' : 'Invoice no.', docNo: no,
    note: cn || dn ? 'Sample reason for the note.' : null,
    ship: { mode: 'Sea FCL · Export', hbl: 'SAMPLE-KLMTD2627000001', shipper: P.shipper.name, consignee: P.consignee.name, vesselVoyage: 'SAMPLE VESSEL / 001W',
      containers: long ? '30 × 20GP, 14 × 40HC' : '1 × 20GP', pol: 'NHAVA SHEVA', pod: 'JEBEL ALI', fpod: '', containerNos: boxes(long ? 44 : 1).map((b) => b.containerNo).join(', ') },
    taxType: 'CGST_SGST', currency: 'INR', lines: ls, remarks: ['Exchange rate: 1 USD = 84.5 INR (sample)'],
    summary: summaryOf(ls),
    totals: { taxable: r2(t.taxable), cgst: r2(t.cgst), sgst: r2(t.sgst), igst: 0, roundOff: r2(grand - exact), grand },
    totalLabel: cn ? 'Total credit (INR)' : dn ? 'Total debit (INR)' : 'Total (INR)',
    chip: cn ? 'Credit note: reduces the amount the customer owes us' : dn ? 'Debit note: adds to the amount the customer owes us' : null,
    words: 'Sample amount in words only',
    bankTitle: 'Bank details for remittance', bank: 'Bank details print for Accounts and Admin.',
    terms: ['Sample term: the app prints the terms saved in Company settings.'],
    footLeft: null, logoSize: [170, 25],
  }
}

void (async () => {
  for (const [k, name] of [['TAX INVOICE', 'TaxInvoice'], ['PROFORMA INVOICE', 'Proforma'], ['CREDIT NOTE', 'CreditNote'], ['DEBIT NOTE', 'DebitNote']] as const) {
    for (const long of [false, true]) {
      const b = await rksPdfBlob(doc(k, long), f)
      writeFileSync(`${dir}/${name}-${long ? 'long' : 'short'}.pdf`, Buffer.from(await b.arrayBuffer()))
      console.log(name, long)
    }
  }
})()
