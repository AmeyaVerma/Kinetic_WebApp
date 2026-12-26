import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { readAll } from '../../lib/readAll'
import type { OpsBooking } from './data'
import { isoDay, todayIso } from './format'

/**
 * New bookings and TEU this month for the RKS Home strip (Siddharth, 23 Dec). A booking belongs to the month of its booking request date
 * (Lifecycle step 1), or the day it was made when that date is not entered: the rule Reports uses (reports/ops/opsReportData.ts), so both agree.
 * By the day it was made alone, the bookings typed in when the ERP started (7 Dec 2026) would all count as December.
 */
export interface MonthFigures { n: number; lastN: number; teu: number; lastTeu: number; split: string; lastMonth: string }

/** Pure: the two months out of all bookings. */
export function monthFigures(bookings: Pick<OpsBooking, 'id' | 'created' | 'teu'>[], request: Map<string, string>, today: string): { now: string[]; f: Omit<MonthFigures, 'split'> } {
  const ym = today.slice(0, 7)
  const [y, m] = ym.split('-').map(Number)
  const last = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
  const month = (b: Pick<OpsBooking, 'id' | 'created'>) => (request.get(b.id) || isoDay(b.created) || '').slice(0, 7)
  const a = bookings.filter((b) => month(b) === ym), p = bookings.filter((b) => month(b) === last)
  const sum = (x: Pick<OpsBooking, 'teu'>[]) => x.reduce((t, b) => t + (b.teu || 0), 0)
  return { now: a.map((b) => b.id), f: { n: a.length, lastN: p.length, teu: sum(a), lastTeu: sum(p), lastMonth: new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' }).format(new Date(`${last}-01T00:00:00Z`)) } }
}

const readRequests = async (bookings: OpsBooking[]) => {
  const { data, error } = await readAll((from, to) => supabase.from('ff_step_dates').select('ff_shipment_id, step_date')
    .in('step_code', ['imp_request', 'exp_request']).not('step_date', 'is', null).order('id').range(from, to))
  const rows = (data as { ff_shipment_id: string; step_date: string }[] | null) ?? []
  return error || (bookings.length > 0 && !rows.length) ? null : new Map(rows.map((r) => [r.ff_shipment_id, r.step_date]))
}
/** F168: the bookings the two month figures count, for the list they open. Null when it cannot be read. */
export async function loadMonthIds(bookings: OpsBooking[]): Promise<Set<string> | null> {
  const req = await readRequests(bookings)
  return req && new Set(monthFigures(bookings, req, todayIso()).now)
}

/** undefined while loading; null when the request dates cannot be read (the figures are then left out, never shown wrong). */
export function useMonthFigures(bookings: OpsBooking[] | undefined): MonthFigures | null | undefined {
  const [out, setOut] = useState<MonthFigures | null | undefined>(undefined)
  useEffect(() => {
    if (!bookings) return
    let live = true
    void (async () => {
      const req = await readRequests(bookings)
      if (!req) { if (live) setOut(null); return }
      const { now, f } = monthFigures(bookings, req, todayIso())
      let split = ''
      if (now.length && now.length <= 300) {
        const v = await supabase.rpc('rks_booking_volumes', { p_ids: now })
        const t = ((v.data as { n20: number; n40: number }[] | null) ?? []).reduce((s, r) => ({ a: s.a + (Number(r.n20) || 0), b: s.b + (Number(r.n40) || 0) }), { a: 0, b: 0 })
        if (!v.error && t.a + 2 * t.b === f.teu) split = `${t.a} × 20' · ${t.b} × 40'`
      }
      if (live) setOut({ ...f, split })
    })().catch(() => { if (live) setOut(null) })
    return () => { live = false }
  }, [bookings])
  return out
}
