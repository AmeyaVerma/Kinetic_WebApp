// Renders the CAN and the Freight Certificate with the sample values of the approved PDFs (docs/rks/documents), so the output can
// be compared with CAN_v2.pdf and FreightCertificate_v2.pdf. Dev tool only: the sample data lives here and nowhere in the app.
//
//   npx rolldown scripts/render-rks-docs-sample.tsx --format cjs --platform node --file <out>.cjs -e react -e @react-pdf/renderer
//   node <out>.cjs <outdir> [can|fc|can2|fc2]   (can2 / fc2 = long values and many containers: the second-page check)
import { readFileSync } from 'node:fs'
import { renderToFile, Font } from '@react-pdf/renderer'
import { createElement } from 'react'
import { withRepeatedHeadings } from '../src/lib/pdf/templates/docKit'
import { CanDocument, FreightCertDocument, type CanPayload, type FcPayload } from '../src/lib/pdf/templates/RksDocuments'
import { containersHeading, totalsOf } from '../src/lib/ffDocMath'

const dir = process.argv[2] ?? '.'
const which = process.argv[3] ?? 'can'
const fontDir = process.cwd().replace(/\\/g, '/') + '/public/fonts/'
Font.register({ family: 'Inter', fonts: [{ src: fontDir + 'Inter-Regular.woff', fontWeight: 400 }, { src: fontDir + 'Inter-Bold.woff', fontWeight: 700 }] })
Font.registerHyphenationCallback((w) => [w])
const fonts = { reg: 'Inter', bold: 'Inter', extra: 'Inter', inter: true }
const logo = 'data:image/png;base64,' + readFileSync('C:/Users/ameya/OneDrive/Desktop/kinetic-erp/docs/rks/documents/rks_logo_notag.png').toString('base64')

const company = {
  legalName: 'RKS GLOBAL LOGISTICS PRIVATE LIMITED',
  addressLine: 'Shop No. 221, 2nd Floor, Ecstasy City of Joy Business Park, Ashok Nagar, Mulund West, Mumbai 400080, Maharashtra',
  tel: '+91 86559 44514', email: 'pricing@rks-global.com', website: 'www.rks-global.com',
  gstin: '27AAOCR7670N1ZE', pan: 'AAOCR7670N', cin: 'U52292MH2025PTC451016',
  registeredOffice: 'J-1203, Jal Vayu Vihar, Ph 1, Pl-20, Sec-20, Kharghar, Panvel, Raigad 410210',
  bankName: 'ICICI BANK', bankAccount: '480705000286', bankIfsc: 'ICIC0004807', tagline: 'Your Cargo. Our Commitment.',
}
const long = which.endsWith('2')

const canContainers = long
  ? Array.from({ length: 40 }, (_, i) => ({ no: `TEST${String(1000000 + i)}`, size: i % 3 ? "40' HC" : "20' GP", seal: `SL${1000 + i}`, description: 'WET DATES IN CARTONS, PREMIUM GRADE, PACKED FOR EXPORT', packages: '1,515 CTN', gross: '18,120.000', net: '17,260.000' }))
  : [{ no: 'CAXU6367851', size: "20' HD", seal: '', description: 'WET DATES', packages: '1,515 CTN', gross: '18,120.000', net: '17,260.000' }]

const can: CanPayload = {
  number: 'RKS/CAN/2026-27/0047', issue_date: '27-Nov-2026', job_no: 'RKSIM2627000047', revision: 0, revision_label: 'Original', company,
  issued_by: 'Documentation, RKS Global Logistics', issued_at: '27-Nov-2026 11:40',
  consignee_name: long ? 'SHIVALIKA GLOBAL TRADING AND INTERNATIONAL LOGISTICS SOLUTIONS PRIVATE LIMITED, A COMPANY WITH A VERY LONG NAME' : 'SHIVALIKA GLOBAL',
  consignee_address: 'Office No. 280, Second Floor, R.S. No. 870 Piki, Times Square, Uma Nagar, Mirzapar Road, Bhuj, Kachchh 370001, Gujarat',
  consignee_ids: 'IEC AFUFS5140J · GSTIN 24AFUFS5140J1ZK', notify: 'SAME AS CONSIGNEE', shipper: 'MEHUL FOODSTUFF TRADING CO. LLC', cha: '',
  eta_pod: '30-Nov-2026', vessel_voyage: 'HONG YONG CHANG SHENG / 15', igm: 'To be advised', igm_item: 'To be advised',
  free_days: '14 days from discharge', free_time_ends: '13-Dec-2026', free_time_est: true, cfs: 'To be advised', empty_yard: 'As per DO',
  pol: 'KHOR AL FAKKAN, AE', etd_pol: '26-Nov-2026', pod: 'NHAVA SHEVA, IN', place_of_delivery: 'NHAVA SHEVA, IN',
  hbl_no: 'KLJEANSA000526', mbl_line: '— / —', shipment_type: 'FCL/FCL · Port to port', hbl_terms: 'Prepaid',
  containers: canContainers, totals: totalsOf(canContainers),
}

const ids = ['HJCU8366827', 'ILCU5233107', 'IALU8220370', 'TNSU2000582', 'TNSU2001640', 'HJCU8369087', 'TNSU2001064', 'TNSU2001948', 'HJCU8393930', 'ILCU5220882', 'GLDU5006893', 'RFCU2178717', 'TNSU2000303']
const fcContainers = long ? Array.from({ length: 43 }, (_, i) => ({ no: `TEST${String(2000000 + i)}`, size: i % 4 ? "20' GP" : "40' HC" })) : ids.map((no) => ({ no, size: "20' GP" }))
const fc: FcPayload = {
  number: 'RKS/FC/2026-27/0153', issue_date: '27-Oct-2026', job_no: 'RKSIM2627000153', revision: 0, revision_label: 'Original', company,
  issued_by: 'Documentation, RKS Global Logistics', issued_at: '27-Oct-2026 16:05',
  shipper_name: 'DBC MERMER MADENCILIK SAN. VE TIC. LTD. STI.', shipper_address: 'Mimar Sinan Mah. Gundogdu Sk. No:59/5, Cekmekoy, Istanbul, Turkey',
  consignee_name: 'NITCO LTD.', consignee_address: 'Sr. No. 176/1/3, Silli Village, Silvassa, Dadra & Nagar Haveli 396230',
  bl_no: 'GEM02026-33978', bl_date: '05-Oct-2026', vessel_voyage: 'MSC AURORA / 642E', pol: 'AMBARLI, TR', pod: 'NHAVA SHEVA, IN', goods: 'MARBLE SLABS',
  containers: fcContainers, containers_heading: containersHeading(fcContainers),
  freight: [{ description: 'Ocean freight, Ambarli to Nhava Sheva', basis: "Per 20' container", qty: '13', currency: 'USD', rate: '1,075.00', amount: '13,975.00' }],
  terms: 'Prepaid', total: '13,975.00', currency: 'USD', words: 'US Dollars Thirteen Thousand Nine Hundred Seventy-Five Only',
}

void (async () => {
if (which.startsWith('can')) await withRepeatedHeadings(async (lay) => { await renderToFile(createElement(CanDocument, { p: can, f: fonts, logo, lay }) as never, `${dir}/can-${which}.pdf`) })
else await renderToFile(createElement(FreightCertDocument, { p: fc, f: fonts, logo }) as never, `${dir}/fc-${which}.pdf`)
console.log('rendered', which)
})()
