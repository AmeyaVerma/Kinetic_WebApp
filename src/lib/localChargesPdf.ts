import { fmtDate } from './dates'
import { amt, curOf, PER, portName, todayIst, validUntil, type LcSheet } from './localCharges'

const SCALES = [1, 0.9, 0.8, 0.72]
/** The one-page PDF, or null when the ports chosen do not fit on one page in a readable size. */
export async function localChargesPdf(sheets: LcSheet[], customer: string | null): Promise<Blob | null> {
  const [{ pdf }, { createElement }, { LocalChargesDocument }, { loadInvoiceFonts }, { loadCompany }, { pdfPageCount }] = await Promise.all([
    import('@react-pdf/renderer'), import('react'), import('./pdf/templates/LocalChargesDocument'), import('./pdf/templates/InvoiceDocument'), import('./ffDocs'), import('./pdf/pageFit'),
  ])
  const [f, co] = await Promise.all([loadInvoiceFonts(), loadCompany()])
  const until = validUntil(sheets)
  const p = {
    company: co.block, customer: customer ?? 'All customers', date: fmtDate(todayIst()), valid: until ? `Valid until ${fmtDate(until)}` : 'Valid until further notice',
    parts: sheets.map((s) => ({
      title: `${portName(s.port.name)}, ${s.dir === 'Export' ? 'export' : 'import'}`, types: s.types.map((t) => t.name),
      rows: s.rows.filter((r) => r.per === 'container' || r.amount != null).map((r) => {
        const show = (n: number | null | undefined) => (n == null ? '' : Number(n) === 0 ? 'Free' : amt(n))
        return { name: r.name, per: PER[r.per], currency: r.currency, gst: `${Number(r.gst)}%`, cells: s.types.map((t) => `${curOf(r, t.id) !== r.currency && r.amounts[t.id] ? `${curOf(r, t.id)} ` : ''}${show(r.amounts[t.id])}`), one: r.per === 'container' ? null : `${show(r.amount)} per ${PER[r.per]}` }
      }),
    })),
  }
  for (const scale of SCALES) {
    const blob = await pdf(createElement(LocalChargesDocument, { p, f, logo: co.logoUrl, scale }) as never).toBlob()
    if ((await pdfPageCount(blob)) === 1) return blob
  }
  return null
}
