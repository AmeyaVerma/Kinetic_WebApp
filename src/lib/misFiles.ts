import { logExport } from './exportLog'
import { sheetBrand, type SheetSpec } from './dsrDownload'
import { boxesOf, inrShort, sumInr, type Report } from './companyReport'
import { beforePay, headOf, lookAt, paidIn, ymAdd, ymWord, type Mis } from './misReport'
import { companyKindOf } from './companyKind'
import { dmy } from './officeExpenses'

const count = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
/** The MIS as files: the same figures as the screen. Excel holds full rupees, so they can be added up; the PDF is two A4 pages in the same look. */
export function misSheet(r: Report, mis: Mis, losses: { profit: number }[], ym: string, company: string, logo: string | null): SheetSpec {
  const a = mis.month(ym), b = mis.month(ymAdd(ym, -1)), head = headOf(r, mis, ym), rows: string[][] = [], kinds: NonNullable<SheetSpec['rowKinds']> = [], pa = mis.pace(ym).toDo, pb = mis.pace(ymAdd(ym, -1)).toDo
  const n = (v: number | null | undefined, none = '') => (v === null || v === undefined ? none : String(Math.round(v)))
  const add = (k: 'row' | 'band' | 'total', ...c: string[]) => { rows.push([...c, '', '', '', '', '', ''].slice(0, 7)); kinds.push(k) }
  add('band', 'The month'); add('total', 'Figure', ymWord(ym, false), ymWord(ymAdd(ym, -1), false))
  const cost = (m: typeof a) => (m.buysN ? n(m.buys) : 'Not entered')
  const pay = (m: typeof a) => (m.both !== null ? 'In office expenses' : m.staff === null ? 'Not entered' : n(m.staff)), off = (m: typeof a) => n(m.both ?? m.office, 'Not typed'), pre = (m: typeof a) => (m.both !== null ? '' : n(beforePay(m), 'Not known')), left = (m: typeof a) => (paidIn(m) ? n(m.left, 'Not known') : 'Not known')
  for (const [l, x, y] of [['New bookings', n(a.booked.length), n(b.booked.length)], ['TEU booked', n(a.teu), n(b.teu)], ['Containers arrived', n(boxesOf(a.arrived)), n(boxesOf(b.arrived))], ['DOs released', n(a.doOut.length), n(b.doOut.length)], ['Empties returned', n(a.empties), n(b.empties)], ['Arrival to DO, days', pa ? String(pa.days) : 'None', pb ? String(pb.days) : 'None'],
    ['Sales, without GST', n(a.sales), n(b.sales)], ['Lines and vendors, without GST', cost(a), cost(b)], ['Bookings closed', n(a.shut), n(b.shut)], ['Profit of closed bookings', n(a.margin, 'Not known'), n(b.margin, 'Not known')], ['Office expenses', off(a), off(b)], ['Staff salaries, total', pay(a), pay(b)], ['Left before salaries', pre(a), pre(b)], ['Left after office and salary costs', left(a), left(b)], ['Received from customers', mis.noReceipts ? 'Not entered' : n(a.received), mis.noReceipts ? 'Not entered' : n(b.received)]]) add('row', l, x, y)
  add('band', 'Month by month'); add('total', 'Month', 'Sales', 'Lines and vendors', 'Profit, closed bookings', 'Office', 'Staff salaries', 'Left over')
  for (const m of mis.trend) add('row', ymWord(m.ym), m.salesN ? n(m.sales) : 'None', cost(m), n(m.margin, 'Not known'), off(m), pay(m), left(m))
  add('band', `Customers owe us, as on ${dmy(r.today)}`); for (const x of mis.owedAge) add('row', x.label, n(x.inr), count(x.n, 'invoice')); add('total', 'Total', n(sumInr(r.receivable)))
  add('band', `We owe lines and vendors, as on ${dmy(r.today)}`); if (r.noBills) add('row', 'No line or vendor bill is in the ERP'); else { for (const x of mis.payAge) add('row', x.label, n(x.inr), count(x.n, 'bill')); add('total', 'Total', n(sumInr(r.payable))) }
  add('band', 'Customers'); add('total', 'Customer', 'Sales', 'TEU booked', 'Owes today'); for (const c of mis.customers(ym)) add('row', c.name, n(c.sales), n(c.teu), n(c.owes))
  add('band', 'Lanes, TEU'); for (const l of mis.lanes(ym, 999)) add('row', l.name, n(l.teu), count(l.n, 'booking'))
  const rowsOff = mis.office(ym).rows; add('band', 'Office expenses, before GST that is claimed back'); for (const x of rowsOff) add('row', x.name, x.inr.toFixed(2)); if (!rowsOff.length) add('row', a.both !== null ? 'Shown only together with staff salaries' : 'None typed for this month')
  add('band', 'What to look at'); for (const l of lookAt(r, mis, losses, ym)) add('row', `${l.bold} ${l.text}`)
  return { title: `MIS ${ymWord(ym)}`, ...sheetBrand(company, logo), heading: [`MIS report, ${ymWord(ym)}${head.running ? `, up to ${dmy(r.today)}` : ''}`, `${head.label}: ${head.big}`], subtitle: [head.say, 'For Admins only. Amounts in rupees.'], noGroups: true, numbers: true, mixed: true, rowKinds: kinds, rows,
    cols: ['Figure', ymWord(ym, false), ymWord(ymAdd(ym, -1), false), '', ' ', '  ', '   '].map((label) => ({ label, group: 'MIS' })) }
}

export async function misPdf(r: Report, mis: Mis, losses: { profit: number }[], ym: string, company: string): Promise<string> {
  const [{ pdf }, { createElement }, { MisDocument }, { loadInvoiceFonts }] = await Promise.all([import('@react-pdf/renderer'), import('react'), import('./pdf/templates/MisDocument'), import('./pdf/templates/InvoiceDocument')])
  const kind = companyKindOf(company), f = await loadInvoiceFonts()
  const blob = await pdf(createElement(MisDocument, { r, mis, losses, ym, company, kind, f, logo: `${window.location.origin}/brand/${kind === 'rks' ? 'rks.png' : 'kinetic-line-light.png'}` }) as never).toBlob()
  const url = URL.createObjectURL(blob), a = document.createElement('a')
  a.href = url; a.download = `MIS ${ymWord(ym)}.pdf`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000)
  logExport('pdf', `MIS ${ymWord(ym)}`)
  return ''
}
/** Rupee words for the PDF: its font has no clean rupee sign. */
export const rs = (s: string) => s.replace(/₹\s?/g, 'Rs ')
export const rsShort = (v: number) => rs(v ? inrShort(v) : '₹0')
