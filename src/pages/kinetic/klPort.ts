import { klRpc } from './klRelease'
import type { SplitMethod } from '../../lib/portInvoiceRead'
import { NV_COST_WORD, isNvCostType, type NvCostType } from '../../lib/nvCostType'

/** Surveyor's port invoices (SQL 3543): the database matches containers to our bookings, refuses a second copy and books only our share. */
export interface PortMatch { container_no: string; booking_id: string; booking_ref: string; direction: string; pol: string | null; pod: string | null; day: string; size: string | null; away: number }
export interface PortBooking { id: string; ref: string; boxes: number; amount: number }
export interface PortInvoice {
  id: string; vendor: string; no: string; date: string; due: string | null; currency: string; taxable: number; gst: number; total: number; our_taxable: number; our_gst: number; our_total: number
  /** What it is for (SQL 3661); port charges when the answer does not say. */ cost?: SplitCost
  split: SplitMethod; note: string | null; by: string | null; at: string; has_file: boolean; path: string | null; paid: boolean; may_remove: boolean; ours: number; others: number; bookings: PortBooking[]
  lines: { container_no: string | null; size: string | null; charge: string | null; amount: number; booking_id: string | null; ref: string | null }[] | null
}
/** What a split invoice is for (SQL 3661): the surveyor's port charges, or a bill over several bookings. */
export type SplitCost = 'port' | NvCostType
export const costWord = (c: string | null | undefined) => (isNvCostType(c) ? NV_COST_WORD[c] : 'Port charges')
export const SPLIT_WORD: Record<SplitMethod, string> = { container: 'amount printed per container', teu: 'lump sum split by TEU', equal: 'lump sum split equally per container', typed: 'amounts typed by hand' }
export async function loadPortInvoices(p: { id?: string; bookingId?: string } = {}): Promise<{ rows: PortInvoice[]; missing: boolean; error: string | null }> {
  const r = await klRpc('kl_port_invoice_list', { p_id: p.id ?? null, p_booking: p.bookingId ?? null })
  return { rows: (r.data as PortInvoice[] | null) ?? [], missing: r.missing, error: r.error }
}
/** Our bookings of each container, the closest to the invoice date first. */
export async function matchBoxes(boxes: string[], date: string): Promise<{ map: Map<string, PortMatch[]>; error: string | null }> {
  const map = new Map<string, PortMatch[]>()
  if (!boxes.length) return { map, error: null }
  const r = await klRpc('kl_port_match', { p_boxes: boxes, p_date: date || null })
  for (const m of (r.data as PortMatch[] | null) ?? []) map.set(m.container_no, [...(map.get(m.container_no) ?? []), m])
  return { map, error: r.error }
}
export const money = (cur: string, v: number | null | undefined) => (v == null ? '' : `${cur === 'INR' ? '₹' : `${cur} `}${Number(v).toLocaleString(cur === 'INR' ? 'en-IN' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
