import type { SheetSpec } from './dsrDownload'
import type { NvItem } from '../pages/kinetic/klNvData'

/**
 * The NVOCC bookings list as an Excel sheet (C5, F166): the rows on screen, in the same order. Dates and numbers are real ones, so they sort and add up. The MBL number stays out, as in the
 * file before it. Profit and whether a slot cost is in are added only when the page hands them over, which it does for an Admin alone.
 */
export function nvBookingsSheet(rows: NvItem[], o: { list: string; search: string; filters: string[]; status: (x: NvItem) => string; today: string; money?: { profit: (x: NvItem) => number | null; slot: (x: NvItem) => string; unit: string } }): Pick<SheetSpec, 'title' | 'heading' | 'subtitle' | 'cols' | 'rows' | 'noGroups' | 'numbers'> {
  const day = (d: string | null | undefined) => { const x = String(d ?? '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(x) ? `${x.slice(8)}/${x.slice(5, 7)}/${x.slice(0, 4)}` : '' }
  const cols: [string, (x: NvItem) => string][] = [
    ['Booking no.', (x) => x.ref], ['Booking date', (x) => day(x.b.bookingDate ?? x.created)], ['Import / Export', (x) => x.type], ['Customer', (x) => x.customer], ['Shipper', (x) => x.shipper], ['Consignee', (x) => x.consignee], ['Customer reference', (x) => x.b.customerReference ?? ''],
    ['Shipping line', (x) => x.line], ['Agents', (x) => x.agents.join(', ')], ['House BL no.', (x) => x.hbl], ['Pickup order (CRO) no.', (x) => x.cros.join(', ')], ['DO no.', (x) => x.dos.join(', ')],
    ['POL', (x) => x.pol], ['POD', (x) => x.pod], ['Final port', (x) => (x.fpod && x.fpod.toLowerCase() !== x.pod.toLowerCase() ? x.fpod : '')], ['Vessel and voyage', (x) => x.vessel], ['ETD (POL)', (x) => day(x.etd)], ['ETA (POD)', (x) => day(x.eta)], ['Cut-off', (x) => day(x.cutoff)],
    ['Containers', (x) => (x.qty ? String(x.qty) : '')], ['Container types', (x) => x.boxText], ['Container numbers', (x) => x.boxNos.join(', ')], ['Status', o.status], ['Next step', (x) => x.next],
    ...(o.money ? [[`Profit, ${o.money.unit}`, (x: NvItem) => { const p = o.money!.profit(x); return p === null ? '' : String(Math.round(p * 100) / 100) }], ['Slot cost', o.money.slot]] as [string, (x: NvItem) => string][] : []),
  ]
  return {
    title: 'NVOCC bookings', heading: ['NVOCC bookings', `${o.list}, ${rows.length} booking${rows.length === 1 ? '' : 's'}, ${day(o.today)}`],
    subtitle: [o.search ? `Search: ${o.search}` : '', o.filters.length ? `Filters: ${o.filters.join(', ')}` : ''].filter(Boolean),
    noGroups: true, numbers: true, cols: cols.map(([label]) => ({ label, group: '' })), rows: rows.map((x) => cols.map(([, f]) => f(x) || '')),
  }
}
