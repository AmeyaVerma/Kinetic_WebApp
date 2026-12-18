import { supabase } from './supabaseClient'
import { isStandInNo } from './containerSlots'
import { fmtDate } from './dates'
import { containerBreakdown, type TypeCount } from './containerLabel'

/**
 * RKS DSR (D2). The DSR is the bookings shown as a report: it holds no data of its own and nothing in it can be typed into.
 * Rows come from two server functions (dsr_import_rows, dsr_export_rows) that leave the Finance block OUT of the
 * response unless the person is Admin or Finance. This file only lays out what the server sent: a column the server did not send is never shown or downloaded.
 */
export type DsrRow = Record<string, unknown> & { id: string; ref: string }

export interface DsrCol {
  key: string
  label: string
  group: string
  kind?: 'date' | 'num' | 'text'
  /** Finance block: shown only when the server sent the key. */
  finance?: boolean
}

export const IMPORT_COLS: DsrCol[] = [
  { key: 'customer', label: 'Customer', group: 'Key details' },
  { key: 'shipper', label: 'Shipper', group: 'Key details' },
  { key: 'containers', label: 'Containers', group: 'Key details' }, // shows the type breakdown (containers_label); totals still use the numeric `containers`
  { key: 'pol', label: 'POL', group: 'Key details' },
  { key: 'pod', label: 'POD', group: 'Key details' },
  { key: 'booking_no', label: 'Booking no.', group: 'Shipment' },
  { key: 'eta_nhava_sheva', label: 'ETA Nhava Sheva', group: 'Shipment', kind: 'date' },
  { key: 'sector', label: 'Sector', group: 'Shipment' },
  { key: 'fpod', label: 'FPOD', group: 'Shipment' },
  { key: 'line', label: 'Line', group: 'Shipment' },
  { key: 'agent', label: 'Agent', group: 'Shipment' },
  { key: 'cha', label: 'CHA', group: 'Shipment' },
  { key: 'consignee', label: 'Consignee', group: 'Shipment' },
  { key: 'vessel', label: 'Vessel', group: 'Shipment' },
  { key: 'hbl_no', label: 'HBL no.', group: 'Shipment' },
  { key: 'mbl_no', label: 'MBL no.', group: 'Shipment' },
  { key: 'booking_request_sent', label: 'Booking request sent', group: 'Docs and dates', kind: 'date' },
  { key: 'booking_confirmed', label: 'Booking confirmed', group: 'Docs and dates', kind: 'date' },
  { key: 'si_draft', label: 'SI draft received', group: 'Docs and dates', kind: 'date' },
  { key: 'si_confirmed', label: 'SI confirmed', group: 'Docs and dates', kind: 'date' },
  { key: 'blfinal_confirmed', label: 'HBL/MBL final confirmed', group: 'Docs and dates', kind: 'date' },
  { key: 'on_board', label: 'On board', group: 'Docs and dates', kind: 'date' },
  { key: 'etd_pol', label: 'ETD POL', group: 'Docs and dates', kind: 'date' },
  { key: 'actual_arrival', label: 'Actual arrival', group: 'Docs and dates', kind: 'date' },
  { key: 'cfs', label: 'CFS', group: 'Destination' },
  { key: 'cfs_nomination', label: 'CFS nomination date', group: 'Destination', kind: 'date' },
  { key: 'odex', label: 'ODEX', group: 'Destination', kind: 'date' },
  { key: 'port_out', label: 'Port out', group: 'Destination', kind: 'date' },
  { key: 'empty_dropoff', label: 'Empty drop-off', group: 'Destination', kind: 'date' },
  { key: 'line_freight_invoice_received', label: 'Line freight invoice received', group: 'Finance', kind: 'date', finance: true },
  { key: 'local_line_invoice_received', label: 'Local line invoice received', group: 'Finance', kind: 'date', finance: true },
  { key: 'our_invoice_ocean_freight', label: 'Our invoice ocean freight', group: 'Finance', kind: 'date', finance: true },
  { key: 'our_invoice_local_charges', label: 'Our invoice local charges', group: 'Finance', kind: 'date', finance: true },
  { key: 'payment_received_amount', label: 'Payment received amount', group: 'Finance', kind: 'num', finance: true },
  { key: 'payment_date', label: 'Payment date', group: 'Finance', kind: 'date', finance: true },
  { key: 'tds_amount', label: 'TDS amount', group: 'Finance', kind: 'num', finance: true },
]

export const EXPORT_COLS: DsrCol[] = [
  { key: 'booking_no', label: 'Booking no.', group: 'Booking' },
  { key: 'booking_request_sent', label: 'Booking request sent', group: 'Booking', kind: 'date' },
  { key: 'booking_confirmation_received', label: 'Booking confirmation received', group: 'Booking', kind: 'date' },
  { key: 'empty_pickup', label: 'Empty pickup', group: 'Booking', kind: 'date' },
  { key: 'containers', label: 'Containers', group: 'Cargo', kind: 'num' },
  { key: 'container_no', label: 'Container no.', group: 'Cargo' },
  { key: 'vessel', label: 'Vessel', group: 'Voyage' },
  { key: 'pol', label: 'POL', group: 'Voyage' },
  { key: 'pod', label: 'POD', group: 'Voyage' },
  { key: 'fpod', label: 'FPOD', group: 'Voyage' },
  { key: 'sob', label: 'SOB', group: 'Voyage', kind: 'date' },
  { key: 'pol_etd', label: 'POL ETD', group: 'Voyage', kind: 'date' },
  { key: 'pod_eta', label: 'POD ETA', group: 'Voyage', kind: 'date' },
  { key: 'fpod_eta', label: 'FPOD ETA', group: 'Voyage', kind: 'date' },
  { key: 'line', label: 'Line', group: 'Parties' },
  { key: 'agent_co_loader', label: 'Agent / co-loader', group: 'Parties' },
  { key: 'shipper', label: 'Shipper', group: 'Parties' },
  { key: 'consignee', label: 'Consignee', group: 'Parties' },
  { key: 'si_draft', label: 'SI draft', group: 'Documents', kind: 'date' },
  { key: 'si_confirmation', label: 'SI confirmation', group: 'Documents', kind: 'date' },
  { key: 'documents_received', label: 'Documents received', group: 'Documents', kind: 'date' },
  { key: 'bl_draft', label: 'B/L draft', group: 'Documents', kind: 'date' },
  { key: 'bl_confirm', label: 'B/L confirm', group: 'Documents', kind: 'date' },
]

/** The Import + Export view: one row per booking with the columns both kinds share. `type`, `etd` and `eta` are built in loadDsrBoth. */
export const BOTH_COLS: DsrCol[] = [
  { key: 'type', label: 'Type', group: 'Booking' },
  { key: 'ref', label: 'Booking', group: 'Booking' },
  { key: 'booking_no', label: 'Booking no.', group: 'Booking' },
  { key: 'customer', label: 'Customer', group: 'Booking' },
  { key: 'containers', label: 'Containers', group: 'Cargo' },
  { key: 'shipper', label: 'Shipper', group: 'Parties' },
  { key: 'consignee', label: 'Consignee', group: 'Parties' },
  { key: 'line', label: 'Line', group: 'Parties' },
  { key: 'pol', label: 'POL', group: 'Voyage' },
  { key: 'pod', label: 'POD', group: 'Voyage' },
  { key: 'vessel', label: 'Vessel', group: 'Voyage' },
  { key: 'etd', label: 'ETD', group: 'Voyage', kind: 'date' },
  { key: 'eta', label: 'ETA', group: 'Voyage', kind: 'date' },
]

const str = (v: unknown) => (v == null ? '' : String(v))

/** The container breakdown for a row the server sent (count + typed rows + the booking's own size/type): one formatter for the DSR, the sheets and the downloads. */
export const rowContainers = (r: Record<string, unknown>): string =>
  containerBreakdown({ count: r.containers as number, types: Array.isArray(r.container_types) ? (r.container_types as TypeCount[]) : null, size: r.size_of_container as string, type: r.container_type as string })

/** Server rows to display rows: derived columns are built here from keys the server sent. */
export function prepareImport(raw: DsrRow[]): DsrRow[] {
  return raw.map((r) => ({
    ...r,
    booking_no: [str(r.agent_booking_no), str(r.line_booking_no)].filter(Boolean).join(' / '),
    containers_label: rowContainers(r),
  }))
}

/** Export DSR: one container per row. A booking with no container numbers yet shows one row (the count still shows). */
export function prepareExport(raw: DsrRow[]): DsrRow[] {
  return raw.flatMap((r) => {
    const nos = Array.isArray(r.container_nos) ? (r.container_nos as string[]).filter((n) => !isStandInNo(n)) : []
    if (nos.length === 0) return [{ ...r, container_no: '', _span: 1 }]
    return nos.map((n, i) => ({ ...r, container_no: n, _span: nos.length, _first: i === 0 }))
  })
}

/** The columns this person may see: a finance column is dropped when the server did not send the key. */
export function visibleCols(cols: DsrCol[], rows: DsrRow[]): DsrCol[] {
  const sent = new Set<string>()
  for (const r of rows) for (const k of Object.keys(r)) sent.add(k)
  return cols.filter((c) => !c.finance || sent.has(c.key))
}

export function cellText(c: DsrCol, r: DsrRow): string {
  const v = c.key === 'containers' && r.containers_label != null ? r.containers_label : r[c.key]
  if (v == null || v === '') return ''
  if (c.kind === 'date') return fmtDate(String(v))
  if (c.kind === 'num') return typeof v === 'number' ? v.toLocaleString('en-IN') : String(v)
  return String(v)
}

export async function loadDsr(kind: 'import' | 'export'): Promise<DsrRow[]> {
  const { data, error } = await supabase.rpc(kind === 'import' ? 'dsr_import_rows' : 'dsr_export_rows')
  if (error) throw new Error(error.message)
  return (Array.isArray(data) ? data : []) as DsrRow[]
}

/** Counts for the three small dashboard tables: shipments (bookings) and containers by a field. */
export function tally(rows: DsrRow[], key: string): { name: string; shipments: number; containers: number }[] {
  const m = new Map<string, { name: string; shipments: number; containers: number }>()
  for (const r of rows) {
    const name = str(r[key]) || '(none)'
    const e = m.get(name) ?? { name, shipments: 0, containers: 0 }
    e.shipments += 1
    e.containers += Number(r.containers) || 0
    m.set(name, e)
  }
  return [...m.values()].sort((a, b) => b.containers - a.containers || a.name.localeCompare(b.name))
}

/** Imports and exports together, one row per booking, newest-first order kept per kind (imports first). Money columns are not part of this view. */
export async function loadDsrBoth(): Promise<DsrRow[]> {
  const [imp, exp] = await Promise.all([loadDsr('import'), loadDsr('export')])
  const a = prepareImport(imp).map((r) => ({ ...r, type: 'Import', etd: r.etd_pol, eta: r.eta_nhava_sheva }))
  const b = exp.map((r) => ({ ...r, type: 'Export', etd: r.pol_etd, eta: r.pod_eta, containers_label: rowContainers(r), booking_no: str(r.booking_no) }))
  return [...a, ...b] as DsrRow[]
}
