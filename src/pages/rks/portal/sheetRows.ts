import { latestText, latestUpdate, type UpdateBox, type UpdateTick } from '../../../lib/latestUpdate'

/** The customer sheet on the portal home page: its rows and words. No screen and no database here, so tests/portal can run it. */
export interface SheetRow {
  ref: string; type: 'Import' | 'Export'; country: string; bookingNo: string | null; hblNo: string | null; containers: number | null; party: string | null
  pol: string | null; pod: string | null; fpod: string | null; line: string | null; vessel: string | null; voyage: string | null; etd: string | null; eta: string | null
  holdLine: string | null; onHold: boolean; remark: string | null; ticks: UpdateTick[]; boxes: UpdateBox[]
}
const s = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : String(v))

export function toSheetRow(r: Record<string, unknown>): SheetRow {
  return {
    ref: String(r.ref), type: r.type === 'Export' ? 'Export' : 'Import', country: s(r.country) ?? 'OTHER', bookingNo: s(r.booking_no), hblNo: s(r.hbl_no), containers: r.containers ? Number(r.containers) : null,
    party: s(r.party), pol: s(r.pol), pod: s(r.pod), fpod: s(r.fpod), line: s(r.line), vessel: s(r.vessel), voyage: s(r.voyage), etd: s(r.etd), eta: s(r.eta),
    holdLine: s(r.hold_line), onHold: !!r.on_hold, remark: s(r.remark), ticks: (r.ticks ?? []) as UpdateTick[], boxes: (r.boxes ?? []) as UpdateBox[],
  }
}

/** One section per direction and country: imports first, the country with the most bookings on top, "OTHER" last. The rows keep the database's order, earliest ETD first. */
export function sheetSections(rows: SheetRow[]) {
  const m = new Map<string, SheetRow[]>()
  for (const r of rows) { const k = `${r.type}|${r.country}`; m.set(k, [...(m.get(k) ?? []), r]) }
  const n = (x: number, w: string) => `${x} ${w}${x === 1 ? '' : 's'}`
  return [...m.entries()].map(([key, list]) => ({
    key, type: list[0].type, country: list[0].country, rows: list, title: `${list[0].country} ${list[0].type.toUpperCase()}S`,
    count: `${n(list.length, 'shipment')} · ${n(list.reduce((t, r) => t + (r.containers ?? 0), 0), 'container')}`,
  })).sort((a, b) => (a.type === b.type ? 0 : a.type === 'Import' ? -1 : 1) || Number(a.country === 'OTHER') - Number(b.country === 'OTHER') || b.rows.length - a.rows.length || a.country.localeCompare(b.country))
}

/** The hold and its reason; else the latest thing that happened, as on the staff sheet; else the plain status word. */
export function sheetStatusText(r: SheetRow, plain: string, today: string): string {
  if (r.onHold) return r.holdLine ? `On hold: ${r.holdLine}` : 'On hold'
  const u = latestUpdate(r.type, r.ticks, r.boxes, r.containers ?? 0, r.type === 'Import' && r.etd && r.etd.slice(0, 10) <= today ? r.etd : null)
  return u ? latestText(u) : plain
}

/** From the invoices this login already sees. A word only, never an amount. */
export function sheetPayment(ref: string, invoices: { bookingRef: string | null; docKind: string; paidAt: string | null }[]): string {
  const mine = invoices.filter((i) => i.bookingRef === ref && i.docKind !== 'Credit Note')
  return mine.length === 0 ? 'Not invoiced' : mine.every((i) => i.paidAt) ? 'Paid' : 'Pending'
}

export const vesselLine = (r: { vessel: string | null; voyage: string | null }): string => {
  const v = (r.vessel ?? '').trim(), y = (r.voyage ?? '').trim()
  return !v || !y || v.toLowerCase().endsWith(y.toLowerCase()) ? v || y : `${v} ${y}`
}
