import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { portsOfBooking } from '../../../lib/ports'
import { useDataStore } from '../../../store/useDataStore'
import { readBlEdits, asDraft } from '../../../lib/pdf/klBlEdits'
import { blPdfBlob } from '../../../lib/pdf/blPdf'
import { portLocode } from '../../../lib/pdf/klBlNumber'
import type { BlSnapshot } from '../../../lib/pdf/blSnapshot'
import { blRoundBefore, type BlRequest } from '../../../lib/blApprovals'
import { shownChanges, shownTexts } from '../../../lib/blShown'
import type { Change } from '../../../lib/invoiceChanges'
import { ownPortAt } from '../../../lib/klOwnPorts'
import { todayIst } from '../../../pages/kinetic/klHomeData'
import { buildKlBl, readSource, type BlChecks, type KlBlRow } from './useKlBl'
import { blNow, otherHouses, ownChecks, type OwnCheck } from './ownChecks'
import { serverLines } from './BlCheck'
import { readKlBoxes } from '../../../lib/klBoxesRead'

/** One line of what the Admin is told before deciding. */
export interface Told extends OwnCheck { /** passed by an Admin, or a reminder: said, not counted as wrong */ note?: boolean }
export interface BlReviewData {
  row: KlBlRow; bookingRef: string; snap: BlSnapshot; blob: Blob; checks: Told[]; changes: { list: Change[]; at: string } | null
  /** what the BL says, box by box, for the customer's SI beside it */ n: ReturnType<typeof blNow> | null; freightTerms: string | null
}

const allBookings = async (id: string) => {
  const st = useDataStore.getState(), hit = () => useDataStore.getState().bookings.find((b) => b.dbId === id)
  await st.fetchBookings()
  return hit() ?? null
}

/** Everything the review of one BL shows, read once for this request and again when the request changes: the BL as it prints, the checks of the maker, and what is different this time. */
export function useBlReview(r: BlRequest, admin: boolean) {
  const [data, setData] = useState<BlReviewData | null>(null), [failed, setFailed] = useState(false), [again, setAgain] = useState(0)
  const seen = r.seen, st = r.bl_status, waiting = r.status === 'Waiting', approved = r.status === 'Approved'
  const load = useCallback(async (): Promise<BlReviewData> => {
    const [l, c, booking, before] = await Promise.all([
      supabase.from('bls').select('*').eq('id', r.bl_id).maybeSingle(), supabase.rpc('kl_bl_checks', { p_booking: r.booking_id }),
      allBookings(r.booking_id), waiting && r.resent ? blRoundBefore(r.id) : Promise.resolve(null)])
    const row = l.data as KlBlRow | null, chk = (c.data ?? null) as BlChecks | null
    if (!row || !booking) throw new Error('read')
    if (row.status !== 'Draft') {
      // what went out is the kept copy, never drawn again from today's booking
      const { data: v } = await supabase.from('document_versions').select('snapshot').eq('booking_id', r.booking_id).eq('doc_type', 'bl').in('equipment_group', [row.bl_number ?? '', '']).order('version', { ascending: false }).limit(1).maybeSingle()
      const snap = (v as { snapshot: BlSnapshot } | null)?.snapshot
      if (!snap) throw new Error('read')
      return { row, bookingRef: booking.id, snap, blob: await blPdfBlob(snap), checks: [], changes: null, n: null, freightTerms: booking.freightTerms ?? null }
    }
    const [source, known] = await Promise.all([readSource(booking), portsOfBooking(booking)]), ports = known.data
    if (known.error) throw new Error('read')
    const base = buildKlBl(row, source, ports, { issuedAt: row.issued_at }), n = blNow(base, readBlEdits(row.current_fields))
    const weDeliver = (portLocode(booking.pod, ports) ?? '').startsWith('IN') || !!ownPortAt(source.ownPorts, booking.pod, booking.bookingDate?.slice(0, 10) || todayIst())
    const [{ data: all }, moved] = await Promise.all([supabase.from('bls').select('*').eq('booking_id', r.booking_id), readKlBoxes(r.booking_id).catch(() => ({ rows: null }))])
    const others = otherHouses((all ?? []) as KlBlRow[], row, (b) => buildKlBl(b, source, ports))
    const { list } = ownChecks({ row, booking, ports, weDeliver, n, others, days: moved.rows ?? [], booked: base.kl?.boxes ?? [] }), s = serverLines(row, chk, null)
    const by = (x: { by: string | null; reason?: string | null }) => `Passed by ${x.by ?? 'an Admin'}${x.reason ? `: ${x.reason}` : ''}`
    const told: Told[] = [...list.map((o) => (o.warn ? { ...o, ok: false } : o)), // a warning is opened for the Admin like something open; he may still approve
      ...(row.role === 'House' && chk ? [
        { id: 'paid', title: 'Charges', ok: s.paid, note: !!chk.paid.passed, text: chk.paid.problem ?? (chk.paid.passed ? by(chk.paid.passed) : chk.paid.paid_on ? `Paid ${chk.paid.paid_on.slice(0, 10).split('-').reverse().join('/')}` : 'Nothing is unpaid') },
        { id: 'mto', title: 'MTO papers', ok: s.mto, note: !!s.mine?.mto_pass, text: s.mine?.mto_pass ? by(s.mine.mto_pass) : chk.mto.problem ?? 'Valid' }] : []),
      ...s.booking.map((t, i) => ({ id: `booking-${i}`, title: 'On the booking', ok: false, text: t })),
      ...(chk?.weight ? [{ id: 'weight', title: 'Weight of the booking', ok: true, note: true, text: chk.weight }] : []),
      ...(!chk ? [{ id: 'server', title: 'Charges and MTO papers', ok: false, text: 'Could not be checked just now' }] : [])]
    // staff see a BL that is not approved marked as a draft, as in the BL maker
    const snap = admin || approved ? n.now : asDraft(n.now)
    return { row, bookingRef: booking.id, snap, blob: await blPdfBlob(snap), checks: told, n, freightTerms: booking.freightTerms ?? null,
      changes: before ? { list: shownChanges(before.was, shownTexts(n.now, row.bl_type, booking.freightTerms)), at: before.was_at } : null }
  }, [r.id, r.bl_id, r.booking_id, r.resent, waiting, approved, admin])
  useEffect(() => {
    let live = true
    setData(null); setFailed(false)
    load().then((d) => { if (live) setData(d) }, () => { if (live) setFailed(true) })
    return () => { live = false }
  }, [load, seen, st, again])
  const tryAgain = useCallback(() => setAgain((n) => n + 1), [])
  return useMemo(() => ({ data, failed, tryAgain }), [data, failed, tryAgain])
}
