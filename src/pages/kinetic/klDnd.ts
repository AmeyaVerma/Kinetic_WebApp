import { supabase } from '../../lib/supabaseClient'
import { displayContainerNo } from '../../lib/klDomain'
import { fmtDate } from '../../lib/dates'
import { isMissing } from './KlState'

export { dndCharge, dndSlabBase, slabName, slabDays, rateText, DND_DEFAULT_FREE_DAYS, type DndCharge, type DndSlab, type SlabsFrom } from './klDndCalc'

/**
 * P4 data for Free days and D&D (K13) and the booking's Invoicing tab. Everything comes from 1005.
 * Days come from depot moves (1002) and the booking's boxes (1004); they are never typed.
 * Amounts arrive only for kl_sees_amounts() (Admin or kl.amounts.view); for everyone else the server sends null.
 */
export interface DndRow {
  bookingId: string
  bookingRef: string
  customer: string | null
  direction: 'Export' | 'Import' | string
  containerId: string
  containerNo: string
  sizeGroup: string | null
  equipmentClass: string | null
  clockStart: string | null
  clockEnd: string | null
  daysUsed: number
  freeDays: number
  waivedDays: number
  freeLeft: number
  over: number
  firstChargeDate: string | null
  billedTo: string | null
  unbilledDays: number
  waiverPending: boolean
  accrued: number | null
  unbilled: number | null
  currency: string | null
}

type Raw = {
  booking_id: string; booking_ref: string; customer: string | null; direction: string; container_id: string; container_no: string
  size_group: string | null; equipment_class: string | null; clock_start: string | null; clock_end: string | null; days_used: number
  free_days: number; waived_days: number; free_left: number; chargeable_days: number; first_charge_date: string | null
  billed_to: string | null; unbilled_days: number; waiver_pending: boolean; accrued: number | null; unbilled: number | null; currency: string | null
}

export async function loadDndBoard(includeClosed = false): Promise<{ rows: DndRow[]; missing: boolean; error: string | null }> {
  const { data, error } = await supabase.rpc('kl_dnd_board', { p_include_closed: includeClosed })
  if (isMissing(error)) return { rows: [], missing: true, error: null }
  if (error) return { rows: [], missing: false, error: error.message }
  const rows = ((data ?? []) as Raw[]).map((r) => ({
    bookingId: r.booking_id, bookingRef: r.booking_ref, customer: r.customer, direction: r.direction, containerId: r.container_id,
    containerNo: r.container_no, sizeGroup: r.size_group, equipmentClass: r.equipment_class, clockStart: r.clock_start, clockEnd: r.clock_end,
    daysUsed: Number(r.days_used ?? 0), freeDays: Number(r.free_days ?? 0), waivedDays: Number(r.waived_days ?? 0), freeLeft: Number(r.free_left ?? 0),
    over: Number(r.chargeable_days ?? 0), firstChargeDate: r.first_charge_date, billedTo: r.billed_to, unbilledDays: Number(r.unbilled_days ?? 0),
    waiverPending: !!r.waiver_pending, accrued: r.accrued === null ? null : Number(r.accrued), unbilled: r.unbilled === null ? null : Number(r.unbilled),
    currency: r.currency,
  }))
  rows.sort((a, b) => b.over - a.over || (a.clockStart ?? '').localeCompare(b.clockStart ?? ''))
  return { rows, missing: false, error: null }
}

/** Where a box stands on its clock, in words for the Status column. */
export type DndState = 'stopped' | 'waiver' | 'billed' | 'running' | 'free'
export function dndState(r: DndRow): DndState {
  if (r.waiverPending) return 'waiver'
  if (r.over > 0 && r.unbilledDays <= 0) return 'billed'
  if (r.clockEnd) return 'stopped'
  return r.over > 0 ? 'running' : 'free'
}
export function dndStateLabel(r: DndRow): string {
  switch (dndState(r)) {
    case 'waiver': return 'Waiver asked'
    case 'billed': return 'Billed'
    case 'stopped': return r.over > 0 ? 'Stopped, to bill' : 'Stopped in free days'
    case 'running': return 'Running'
    default: return `Day ${Math.max(1, r.daysUsed)} of ${r.freeDays}`
  }
}

export interface DndTariff {
  id: string; name: string; direction: string; equipmentClass: string; freeDays: number; currency: string; validFrom: string; validTo: string | null
  slabs: { id: string; fromDay: number; toDay: number | null; rate20: number | null; rate40: number | null }[]
}

const num = (v: unknown): number | null => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v))

/** Admin and kl.amounts.view: the tariffs with rates. RLS returns nothing for anyone else. */
export async function loadTariffs(): Promise<{ tariffs: DndTariff[]; missing: boolean }> {
  const { data, error } = await supabase.from('dnd_tariffs')
    .select('id, name, direction, equipment_class, free_days, currency, valid_from, valid_to, dnd_tariff_slabs(id, from_day, to_day, rate_20, rate_40)')
    .order('direction').order('equipment_class').order('valid_from', { ascending: false })
  if (isMissing(error)) return { tariffs: [], missing: true }
  type T = { id: string; name: string; direction: string; equipment_class: string; free_days: number; currency: string; valid_from: string; valid_to: string | null; dnd_tariff_slabs: { id: string; from_day: number; to_day: number | null; rate_20: number | null; rate_40: number | null }[] | null }
  return {
    missing: false,
    tariffs: ((data ?? []) as T[]).map((t) => ({
      id: t.id, name: t.name, direction: t.direction, equipmentClass: t.equipment_class, freeDays: t.free_days, currency: t.currency, validFrom: t.valid_from, validTo: t.valid_to,
      slabs: (t.dnd_tariff_slabs ?? []).map((s) => ({ id: s.id, fromDay: s.from_day, toDay: s.to_day, rate20: num(s.rate_20), rate40: num(s.rate_40) })).sort((a, b) => a.fromDay - b.fromDay),
    })),
  }
}

/** Staff: free days and the number of slabs, no rates. */
export async function loadFreeDays(): Promise<{ rows: { direction: string; equipmentClass: string; freeDays: number; slabs: number }[]; missing: boolean }> {
  const { data, error } = await supabase.rpc('kl_dnd_free_days')
  if (isMissing(error)) return { rows: [], missing: true }
  return { missing: false, rows: ((data ?? []) as { direction: string; equipment_class: string; free_days: number; slabs: number }[]).map((r) => ({ direction: r.direction, equipmentClass: r.equipment_class, freeDays: r.free_days, slabs: r.slabs })) }
}

export interface DndWaiver { id: string; ref: string | null; summary: string; status: string; requestedBy: string; requestedAt: string; decidedBy: string | null; days: number | null; reason: string | null; bookingId: string | null }
export async function loadWaivers(): Promise<DndWaiver[]> {
  const { data } = await supabase.from('approvals').select('id, entity_ref, summary, status, requested_by, requested_at, decided_by, payload, booking_id')
    .eq('entity_type', 'dnd_waiver').order('requested_at', { ascending: false }).limit(100)
  type A = { id: string; entity_ref: string | null; summary: string; status: string; requested_by: string; requested_at: string; decided_by: string | null; payload: { days?: number; reason?: string } | null; booking_id: string | null }
  return ((data ?? []) as A[]).map((a) => ({ id: a.id, ref: a.entity_ref, summary: a.summary, status: a.status, requestedBy: a.requested_by, requestedAt: a.requested_at, decidedBy: a.decided_by, days: a.payload?.days ?? null, reason: a.payload?.reason ?? null, bookingId: a.booking_id }))
}

/** Draft detention bills on one booking that are not on an invoice yet (amount readers only). */
export interface DndBill { id: string; containerNo: string; from: string; to: string; days: number; amount: number; currency: string }
export async function loadDraftBills(bookingId: string): Promise<{ bills: DndBill[]; missing: boolean }> {
  const { data, error } = await supabase.from('dnd_billing')
    .select('id, billed_from, billed_to, chargeable_days, amount, currency, containers(container_no)')
    .eq('booking_id', bookingId).eq('status', 'draft').is('invoice_id', null).order('billed_from')
  if (isMissing(error)) return { bills: [], missing: true }
  type B = { id: string; billed_from: string; billed_to: string; chargeable_days: number; amount: number; currency: string; containers: { container_no: string } | { container_no: string }[] | null }
  return {
    missing: false,
    bills: ((data ?? []) as B[]).map((b) => {
      const c = Array.isArray(b.containers) ? b.containers[0] : b.containers
      return { id: b.id, containerNo: c?.container_no ?? '', from: b.billed_from, to: b.billed_to, days: b.chargeable_days, amount: Number(b.amount), currency: b.currency }
    }),
  }
}

/** The invoice line text. It must start "Detention <box>" so 1005 links the bill to the invoice when it is saved. */
export function detentionLine(b: DndBill): string {
  return `Detention ${displayContainerNo(b.containerNo)}, ${fmtDate(b.from)} to ${fmtDate(b.to)}, ${b.days} day${b.days === 1 ? '' : 's'}`
}

export async function dndRpc(fn: string, args: Record<string, unknown>): Promise<string | null> {
  const { error } = await supabase.rpc(fn, args)
  return error ? error.message : null
}

/** One change to a tariff (1350): who changed what, and when. Admin and kl.amounts.view only. `missing` = 1350 not applied yet. */
export interface DndTariffChange { id: string; at: string; who: string; what: string; tariff: string; direction: string | null; equipmentClass: string | null; oldValue: string | null; newValue: string | null }
export async function loadTariffHistory(limit = 200): Promise<{ rows: DndTariffChange[]; missing: boolean; error: string | null }> {
  const { data, error } = await supabase.from('dnd_tariff_history')
    .select('id, changed_at, changed_by_name, what, tariff_name, direction, equipment_class, old_value, new_value')
    .order('changed_at', { ascending: false }).limit(limit)
  if (isMissing(error)) return { rows: [], missing: true, error: null }
  if (error) return { rows: [], missing: false, error: error.message }
  type H = { id: string; changed_at: string; changed_by_name: string | null; what: string; tariff_name: string | null; direction: string | null; equipment_class: string | null; old_value: string | null; new_value: string | null }
  return {
    missing: false, error: null,
    rows: ((data ?? []) as H[]).map((h) => ({ id: h.id, at: h.changed_at, who: h.changed_by_name ?? 'Unknown user', what: h.what, tariff: h.tariff_name ?? '', direction: h.direction, equipmentClass: h.equipment_class, oldValue: h.old_value, newValue: h.new_value })),
  }
}

/** The import slab rule set in Settings > NVOCC rules. */
export async function loadImportSlabRule(): Promise<'free_days_end' | 'tariff_free_days' | null> {
  const { data, error } = await supabase.from('kl_settings').select('value').eq('key', 'import_slabs_from').maybeSingle()
  if (error || !data) return null
  const v = (data as { value: unknown }).value
  return v === 'customer_free_days' ? 'free_days_end' : v === 'standard_free_days' ? 'tariff_free_days' : null
}
