import type { FfShipment } from './types'

/**
 * R4: the bookings-list filters. Within one filter the choices are OR; across filters they are AND.
 * Status (decided): Booked = only step 1 done; Open = a later step is done and the booking is not closed; Closed = Close shipment is ticked; Hold = On hold.
 * The same words are used by the list, the Filters panel and the party and agent reports, so the numbers cannot drift.
 */
export type FilterKey = 'type' | 'customer' | 'shipper' | 'consignee' | 'pol' | 'pod' | 'fpod' | 'line' | 'agent' | 'vessel' | 'mode' | 'incoterm' | 'status'
export const FILTER_KEYS: FilterKey[] = ['type', 'customer', 'shipper', 'consignee', 'pol', 'pod', 'fpod', 'line', 'agent', 'vessel', 'mode', 'incoterm', 'status']
export const FILTER_LABEL: Record<FilterKey, string> = { type: 'Import / Export', customer: 'Customer', shipper: 'Shipper', consignee: 'Consignee', pol: 'POL', pod: 'POD', fpod: 'FPOD', line: 'Shipping line', agent: 'Agent', vessel: 'Vessel', mode: 'Mode', incoterm: 'Incoterm', status: 'Status' }
export type BookingFilters = Record<FilterKey, string[]>
export const emptyFilters = (): BookingFilters => ({ type: [], customer: [], shipper: [], consignee: [], pol: [], pod: [], fpod: [], line: [], agent: [], vessel: [], mode: [], incoterm: [], status: [] })
export const STATUSES = ['Booked', 'Open', 'Closed', 'Hold'] as const
export type DecidedStatus = (typeof STATUSES)[number] | 'Cancelled'

type Row = Pick<FfShipment, 'workflowStatus' | 'onHold' | 'lcClosed' | 'lcDone' | 'bookingType' | 'customerName' | 'shipper' | 'portOfLoading' | 'origin' | 'destination' | 'fpod'> & Partial<Pick<FfShipment, 'consignee' | 'lineName' | 'agentName' | 'vesselName' | 'mode' | 'incoterm'>>

export function decidedStatus(f: Pick<Row, 'workflowStatus' | 'onHold' | 'lcClosed' | 'lcDone'>): DecidedStatus {
  if (f.workflowStatus === 'Cancelled') return 'Cancelled'
  if (f.onHold) return 'Hold'
  if (f.lcClosed) return 'Closed'
  return (f.lcDone ?? 0) <= 1 ? 'Booked' : 'Open'
}
export const polOf = (f: Pick<Row, 'portOfLoading' | 'origin'>) => (f.portOfLoading || f.origin || '').trim()

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase()
export function valueOf(f: Row, k: FilterKey): string {
  switch (k) {
    case 'type': return f.bookingType ?? ''
    case 'customer': return f.customerName ?? ''
    case 'shipper': return f.shipper ?? ''
    case 'pol': return polOf(f)
    case 'pod': return f.destination ?? ''
    case 'fpod': return f.fpod ?? ''
    case 'consignee': return f.consignee ?? ''
    case 'line': return f.lineName ?? ''
    case 'agent': return f.agentName ?? ''
    case 'vessel': return f.vesselName ?? ''
    case 'mode': return f.mode ?? ''
    case 'incoterm': return f.incoterm ?? ''
    case 'status': return decidedStatus(f)
  }
}
export function applyFilters<T extends Row>(rows: T[], flt: BookingFilters): T[] {
  const active = FILTER_KEYS.filter((k) => flt[k].length > 0)
  if (!active.length) return rows
  return rows.filter((f) => active.every((k) => flt[k].some((v) => norm(v) === norm(valueOf(f, k)))))
}
/** The choices a filter offers: what the bookings actually hold, sorted, with how many each. */
export function optionsFor(rows: Row[], k: FilterKey): { value: string; n: number }[] {
  if (k === 'status') return STATUSES.map((s) => ({ value: s, n: rows.filter((r) => decidedStatus(r) === s).length }))
  const m = new Map<string, { value: string; n: number }>()
  for (const r of rows) { const v = valueOf(r, k).trim(); if (!v) continue; const e = m.get(norm(v)) ?? { value: v, n: 0 }; e.n++; m.set(norm(v), e) }
  return [...m.values()].sort((a, b) => a.value.localeCompare(b.value))
}

/** URL form: ?customer=A|B&status=Open. "|" separates values (a name never holds one). */
export function filtersFromParams(p: URLSearchParams): BookingFilters {
  const f = emptyFilters()
  for (const k of FILTER_KEYS) { const v = p.get(k); if (v) f[k] = v.split('|').map((x) => x.trim()).filter(Boolean) }
  return f
}
export function filtersToParams(p: URLSearchParams, f: BookingFilters): URLSearchParams {
  const n = new URLSearchParams(p)
  for (const k of FILTER_KEYS) { if (f[k].length) n.set(k, f[k].join('|')); else n.delete(k) }
  return n
}
export const hasFilters = (f: BookingFilters) => FILTER_KEYS.some((k) => f[k].length > 0)
