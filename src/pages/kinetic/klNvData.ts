import { supabase } from '../../lib/supabaseClient'
import type { Booking } from '../../lib/types'

/**
 * Reads for the NVOCC bookings list (plan part 2, 18 Dec): per booking the BL numbers, CRO numbers, DO numbers, the boxes on it and
 * the depots, so the list can search, filter and show them. No money is read here, for anyone.
 */
export interface NvExtras {
  /** HBL numbers (house BLs, cancelled left out) */
  hbls: Map<string, string[]>
  /** every BL number and carrier booking number, for search */
  blTexts: Map<string, string[]>
  cros: Map<string, string[]>
  croDepots: Map<string, string[]>
  dos: Map<string, string[]>
  /** container numbers of the boxes on the booking (released boxes left out) */
  boxes: Map<string, string[]>
  depotNames: Map<string, string>
}

const add = (m: Map<string, string[]>, k: string, v: string | null | undefined) => {
  const t = (v ?? '').trim()
  if (!t) return
  const l = m.get(k) ?? []
  if (!l.includes(t)) l.push(t)
  m.set(k, l)
}

/** One read in parts of 150 ids, so a long list never makes an address too long for the server. */
async function inParts<T>(ids: string[], read: (part: string[]) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await read(ids.slice(i, i + 150))
    if (!error) out.push(...((data ?? []) as T[]))
  }
  return out
}

export async function loadNvExtras(ids: string[]): Promise<NvExtras> {
  const ex: NvExtras = { hbls: new Map(), blTexts: new Map(), cros: new Map(), croDepots: new Map(), dos: new Map(), boxes: new Map(), depotNames: new Map() }
  if (!ids.length) return ex
  type Bl = { booking_id: string; bl_number: string | null; carrier_booking_no: string | null; mbl_number?: string | null; role: string | null; status: string | null }
  type Cro = { booking_id: string; cro_no: string | null; depot_id: string | null; voided_at: string | null }
  type Do = { booking_id: string; do_no: string | null; voided_at: string | null }
  type Bc = { booking_id: string; container_id: string; released_at: string | null }
  const [bls, cros, dos, bcs, depots] = await Promise.all([
    inParts<Bl>(ids, (p) => supabase.from('bls').select('booking_id, bl_number, carrier_booking_no, role, status').in('booking_id', p)),
    inParts<Cro>(ids, (p) => supabase.from('cro_documents').select('booking_id, cro_no, depot_id, voided_at').in('booking_id', p)),
    inParts<Do>(ids, (p) => supabase.from('kl_delivery_orders').select('booking_id, do_no, voided_at').in('booking_id', p)),
    inParts<Bc>(ids, (p) => supabase.from('booking_containers').select('booking_id, container_id, released_at').in('booking_id', p)),
    supabase.from('empty_depots').select('id, name'),
  ])
  for (const r of bls) {
    add(ex.blTexts, r.booking_id, r.bl_number); add(ex.blTexts, r.booking_id, r.carrier_booking_no)
    if ((r.role ?? '') === 'House' && r.status !== 'Cancelled') add(ex.hbls, r.booking_id, r.bl_number)
  }
  for (const r of cros) {
    if (r.voided_at) continue
    add(ex.cros, r.booking_id, r.cro_no)
    if (r.depot_id) add(ex.croDepots, r.booking_id, r.depot_id)
  }
  for (const r of dos) if (!r.voided_at) add(ex.dos, r.booking_id, r.do_no)
  for (const [id, name] of ((depots.data ?? []) as { id: string; name: string }[]).map((d) => [d.id, d.name] as const)) ex.depotNames.set(id, name)
  const live = bcs.filter((r) => !r.released_at)
  const cids = [...new Set(live.map((r) => r.container_id))]
  const cs = await inParts<{ id: string; container_no: string }>(cids, (p) => supabase.from('containers').select('id, container_no').in('id', p))
  const no = new Map(cs.map((c) => [c.id, c.container_no]))
  for (const r of live) add(ex.boxes, r.booking_id, (no.get(r.container_id) ?? '').toUpperCase())
  return ex
}

/** Box clocks of import bookings for the arrival sheet: the server clock (kl_box_clock) and the lifecycle box dates. */
export interface NvClockRow { containerNo: string; clockStart: string | null; clockEnd: string | null; firstChargeDate: string | null; dischargeMark: string | null; emptyReturnMark: string | null }
export async function loadNvClocks(ids: string[]): Promise<Map<string, NvClockRow[]>> {
  const out = new Map<string, NvClockRow[]>()
  if (!ids.length) return out
  const marks = await inParts<{ booking_id: string; key: string; container_no: string; completed_at: string | null }>(ids, (p) =>
    supabase.from('container_activity_marks').select('booking_id, key, container_no, completed_at').in('booking_id', p).in('key', ['discharge', 'empty_return']))
  const markOf = new Map<string, string>()
  for (const m of marks) if (m.completed_at) markOf.set(`${m.booking_id}|${m.key}|${m.container_no.trim().toUpperCase()}`, m.completed_at.slice(0, 10))
  type K = { container_no: string; clock_start: string | null; clock_end: string | null; first_charge_date: string | null }
  // a few at a time, so a long list does not send dozens of calls at once
  for (let i = 0; i < ids.length; i += 6) {
    const part = ids.slice(i, i + 6)
    const res = await Promise.all(part.map((id) => supabase.rpc('kl_box_clock', { p_booking: id })))
    part.forEach((id, j) => {
      const rows = ((res[j].error ? [] : res[j].data ?? []) as K[]).map((k) => {
        const no = (k.container_no ?? '').trim().toUpperCase()
        return { containerNo: no, clockStart: k.clock_start, clockEnd: k.clock_end, firstChargeDate: k.first_charge_date,
          dischargeMark: markOf.get(`${id}|discharge|${no}`) ?? null, emptyReturnMark: markOf.get(`${id}|empty_return|${no}`) ?? null }
      })
      // boxes with lifecycle dates that the server clock does not list (typed numbers, not allocated from the fleet)
      for (const m of marks) {
        if (m.booking_id !== id || !m.completed_at) continue
        const no = m.container_no.trim().toUpperCase()
        if (rows.some((r) => r.containerNo === no)) continue
        rows.push({ containerNo: no, clockStart: null, clockEnd: null, firstChargeDate: null,
          dischargeMark: markOf.get(`${id}|discharge|${no}`) ?? null, emptyReturnMark: markOf.get(`${id}|empty_return|${no}`) ?? null })
      }
      out.set(id, rows)
    })
  }
  return out
}

/** One NVOCC booking as the list, the DSR and the arrival sheet show it. Built from the booking and the reads above; no money. */
export interface NvItem {
  b: Booking
  id: string
  dbId: string | null
  ref: string
  customer: string
  type: 'Import' | 'Export'
  /** Export, Import or Cross trade */
  typeLabel: string
  status: string
  /** "2 x 20GP, 1 x 40HC" */
  boxText: string
  /** "1 of 3 allocated", "2 of 3 out" ... */
  boxSub: string
  qty: number
  allocated: number | null
  boxNos: string[]
  boxTypes: string[]
  hbl: string
  mbl: string
  cros: string[]
  dos: string[]
  agents: string[]
  depots: string[]
  next: string
  cutoff: string | null
  vessel: string
  line: string
  pol: string
  pod: string
  fpod: string
  etd: string | null
  eta: string | null
  shipper: string
  consignee: string
  created: string
  isTest: boolean
}
