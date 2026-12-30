import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { istDay } from '../../lib/dates'
import type { Booking } from '../../lib/types'
import { loadBookingBoxes, type KlBookingBox, type KlCro } from '../../pages/kinetic/klBookings'
import { loadReleaseState } from '../../pages/kinetic/klRelease'
import { loadLatestChange } from '../booking/BookingAuditLog'
import { klLatestChange } from './KlBookingHistory'
import { useFeature } from '../../lib/features'
import { useKlBookingStatus } from './KlBookingStatus'
import {
  boxCountOf, boxLine, croState, currentCro, hblNumber, klNextStep, msdsMissing, todayIstDay,
  type CroState, type NextStep,
} from './klBookingRules'

/**
 * Everything the Kinetic NVOCC booking page works its answers out from, loaded once and shared by the header, the
 * Overview and the tabs, so they can never disagree (K-F20, K-F38, K-F39). Each part falls back quietly when its SQL
 * is not applied or the person may not read it (the invoice list is refused to people without NVOCC read rights).
 */
export interface KlBookingFacts {
  loaded: boolean
  status: string | null
  statusMissing: boolean
  boxes: KlBookingBox[]
  cros: KlCro[]
  boxesMissing: boolean
  cro: KlCro | null
  croState: CroState | null
  allocated: number
  qty: number
  boxLine: string
  msdsPath: string | null
  msdsMissing: boolean
  surveyorId: string | null
  emptyYardId: string | null
  shippingLine: string | null
  holdReason: string | null
  hbl: string | null
  bls: { id: string; role: string; status: string; blNumber: string | null; createdAt: string | null }[]
  invoices: { docKind: string | null; status: string | null; paid: boolean; number: string | null }[] | null
  /** May the House BL (export) or the DO (import) go? The database's answer (SQL 3521); null while it is not known. */
  release: { open: boolean; reason: string | null } | null
  /** Papers made in the ERP itself: the live Delivery order's number and the steps ticked on the Lifecycle (D17: they stood as Pending). */
  made: { doNo: string | null; ticked: string[] }
  latest: { text: string; at: string } | null
  next: NextStep
  reload: () => void
}

export function useKlBookingFacts(booking: Booking, enabled: boolean): KlBookingFacts {
  const dbId = booking.dbId, histOn = useFeature('nv_history')
  const [tick, setTick] = useState(0)
  const st = useKlBookingStatus(dbId, enabled, tick)
  const reload = useCallback(() => setTick((n) => n + 1), [])
  const [box, setBox] = useState<{ boxes: KlBookingBox[]; cros: KlCro[]; missing: boolean } | null>(null)
  const [row, setRow] = useState<{ msds_path: string | null; surveyor_ref_id: string | null; surveyor_id: string | null; empty_yard_id: string | null; depot_id: string | null; shipping_line: string | null; hold_reason: string | null } | null>(null)
  const [bls, setBls] = useState<KlBookingFacts['bls']>([])
  const [invoices, setInvoices] = useState<KlBookingFacts['invoices']>(null)
  const [release, setRelease] = useState<KlBookingFacts['release']>(null)
  const [made, setMade] = useState<KlBookingFacts['made']>({ doNo: null, ticked: [] })
  const [latest, setLatest] = useState<KlBookingFacts['latest']>(null)
  const [done, setDone] = useState(false)

  useEffect(() => {
    if (!enabled || !dbId) return
    let live = true
    void Promise.all([
      loadBookingBoxes(dbId),
      supabase.from('bookings').select('msds_path, surveyor_ref_id, surveyor_id, empty_yard_id, depot_id, shipping_line, hold_reason').eq('id', dbId).maybeSingle(),
      supabase.from('bls').select('id, role, status, bl_number, created_at').eq('booking_id', dbId),
      supabase.rpc('kl_invoice_status', { p_booking: dbId }),
      loadReleaseState(dbId),
      histOn ? klLatestChange(dbId) : loadLatestChange(dbId),
      supabase.from('kl_delivery_orders').select('do_no').eq('booking_id', dbId).is('voided_at', null).order('version', { ascending: false }).limit(1),
      supabase.from('booking_milestones').select('key').eq('booking_id', dbId).in('key', ['lc_vgm', 'lc_do_released', 'lc_can_sent']).not('completed_at', 'is', null),
    ]).then(([b, r, l, inv, o, last, dord, ticks]) => {
      if (!live) return
      setBox({ boxes: b.boxes, cros: b.cros, missing: b.missing })
      setRow((r.data as typeof row) ?? null)
      type L = { id: string; role: string; status: string; bl_number: string | null; created_at: string | null }
      setBls(((l.data ?? []) as L[]).map((x) => ({ id: x.id, role: x.role, status: x.status, blNumber: x.bl_number, createdAt: x.created_at })))
      type I = { number: string | null; doc_kind: string | null; status: string | null; paid: boolean | null }
      setInvoices(inv.error ? null : ((inv.data ?? []) as I[]).map((x) => ({ docKind: x.doc_kind, status: x.status, paid: !!x.paid, number: x.number })))
      const why = o.state && (o.state.direction === 'Import' ? o.state.do_problem : o.state.bl_problem)
      setRelease(o.state ? { open: !why, reason: why } : null)
      setLatest(last)
      setMade({ doNo: ((dord.data ?? []) as { do_no: string | null }[])[0]?.do_no ?? null, ticked: ((ticks.data ?? []) as { key: string }[]).map((x) => x.key) })
      setDone(true)
    }, () => { if (live) setDone(true) })
    return () => { live = false }
  // read again too when the surveyor or a depot was saved on another tab
  }, [dbId, enabled, tick, histOn, booking.surveyorRefId, booking.depotId, booking.emptyYardId])

  return useMemo<KlBookingFacts>(() => {
    const today = todayIstDay()
    const boxes = box?.boxes ?? []
    const cros = box?.cros ?? []
    const cro = currentCro(cros)
    const cs = cro ? croState(cro, boxes, today) : null
    const allocated = boxes.filter((b) => !b.releasedAt).length
    const qty = boxCountOf(booking.numberOfContainers, booking.containerQty)
    const missing = msdsMissing(booking.hazmatStatus, row?.msds_path)
    const status = st.status
    const next = klNextStep({
      status, direction: booking.direction, cancelled: booking.cancelled, onHold: status === 'Hold' || !!row?.hold_reason,
      qty, allocated, cro: cro && cs ? { state: cs, validUntil: cro.validUntil } : null,
      hasSurveyor: !!(row?.surveyor_ref_id || row?.surveyor_id), hasEmptyYard: !!(row?.empty_yard_id || row?.depot_id), hasDepot: !!row?.depot_id,
      msdsMissing: missing, releaseOpen: release ? release.open : null, hasHbl: bls.some((b) => b.role === 'House' && b.status !== 'Cancelled') || !!booking.hblNo, doOut: !!made.doNo,
      sailDue: !!booking.etd && istDay(booking.etd) < today,
    })
    return {
      loaded: done && (st.loaded || !enabled), status, statusMissing: st.missing, boxes, cros, boxesMissing: !!box?.missing,
      cro, croState: cs, allocated, qty, boxLine: boxLine(qty, booking.containerType, booking.sizeOfContainer),
      msdsPath: row?.msds_path ?? null, msdsMissing: missing, surveyorId: booking.surveyorRefId ?? row?.surveyor_ref_id ?? row?.surveyor_id ?? null,
      emptyYardId: row?.empty_yard_id ?? row?.depot_id ?? null, shippingLine: row?.shipping_line ?? null, holdReason: row?.hold_reason ?? null,
      hbl: hblNumber(bls, booking.hblNo), bls, invoices, release, made, latest, next, reload,
    }
  }, [box, row, bls, invoices, release, made, latest, done, st.status, st.loaded, st.missing, enabled, booking, reload])
}
