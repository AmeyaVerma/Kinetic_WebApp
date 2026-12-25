import type { SheetSpec } from './dsrDownload'
import type { OpsBooking } from '../components/ops/data'

/** The Bookings list as an Excel sheet (RKS audit F166): the rows on screen, in the same order, with what the list has no room for. No rate and no amount is on it. */
export function bookingsSheet(rows: OpsBooking[], o: { list: string; search: string; filters: string[]; status: (b: OpsBooking) => string; next: (b: OpsBooking) => string; today: string }): Pick<SheetSpec, 'title' | 'heading' | 'subtitle' | 'cols' | 'rows' | 'noGroups'> {
  const day = (d: string | null | undefined) => { const x = String(d ?? '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(x) ? `${x.slice(8)}/${x.slice(5, 7)}/${x.slice(0, 4)}` : '' }
  const cols: [string, (b: OpsBooking) => string][] = [
    ['Booking no.', (b) => b.ref], ['Import / Export', (b) => b.type], ['Customer', (b) => b.customer], ['Shipper', (b) => b.shipper], ['Consignee', (b) => b.consignee], ['Customer reference', (b) => b.customerRef ?? ''],
    ['Line', (b) => b.line], ['Line booking no.', (b) => b.lineBookingNo], ['Agent', (b) => b.agent], ['MBL no.', (b) => b.mbl], ['HBL no.', (b) => b.hbl],
    ['POL', (b) => b.pol], ['POD', (b) => b.pod], ['Final port', (b) => (b.fpod && b.fpod.toLowerCase() !== b.pod.toLowerCase() ? b.fpod : '')], ['Vessel', (b) => b.vessel], ['Voyage', (b) => b.voyage], ['ETD (POL)', (b) => day(b.etd)], ['ETA (POD)', (b) => day(b.eta)],
    ['Containers', (b) => b.sizeType || (b.containers ? String(b.containers) : '')], ['Container numbers', (b) => b.containerNos.join(', ')], ['Status', o.status], ['Next step', o.next],
  ]
  return {
    title: 'Bookings', heading: ['Bookings', `${o.list}, ${rows.length} booking${rows.length === 1 ? '' : 's'}, ${day(o.today)}`],
    subtitle: [o.search ? `Search: ${o.search}` : '', o.filters.length ? `Filters: ${o.filters.join(', ')}` : ''].filter(Boolean),
    noGroups: true, cols: cols.map(([label]) => ({ label, group: '' })), rows: rows.map((b) => cols.map(([, f]) => f(b) || '')),
  }
}
