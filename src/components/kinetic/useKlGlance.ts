import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import type { KlGlance, KlMay, KlTab } from '../../lib/klGlance'
import { useAccess } from '../../lib/access'
import { useContainerRights } from '../../lib/containerRights'
import { useBookingEdit } from '../booking/BookingEditContext'
import { useOpsRole } from '../ops/role'
import { useKlMoney } from '../../lib/klMoney'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { useBoxesChanged } from './klBoxesChanged'
import { useLcVersionOf } from './klLcVersion'

/** The facts at the top of a Kinetic NVOCC booking (SQL 3682), read again when a date, a step, a release or an invoice changes. undefined while loading, null when it could not be read. */
export function useKlGlance(bookingId: string | undefined, enabled: boolean, version: string | number = 0): KlGlance | null | undefined {
  const [g, setG] = useState<KlGlance | null | undefined>(undefined)
  const [tick, setTick] = useState(0)
  const boxes = useBoxesChanged((x) => x.v), steps = useLcVersionOf(bookingId)
  useEffect(() => {
    const again = () => setTick((n) => n + 1)
    window.addEventListener('kl-release-changed', again)
    return () => window.removeEventListener('kl-release-changed', again)
  }, [])
  useEffect(() => {
    if (!enabled || !bookingId) return
    let live = true
    void Promise.resolve(supabase.rpc('kl_booking_glance', { p_booking: bookingId })).then(({ data, error }) => { if (live) setG(error ? null : (data as KlGlance | null)) }, () => { if (live) setG(null) })
    return () => { live = false }
  }, [bookingId, enabled, version, tick, boxes, steps])
  return g
}

/** The tabs this person can work on: a button never leads to a place where they can change nothing. */
export function useKlMay(tabs: ReadonlySet<string>): KlMay {
  const { can } = useAccess(), { canEdit } = useBookingEdit(), dates = useContainerRights().dates, { admin } = useOpsRole(), { seesAmounts } = useKlMoney(), viewAs = useAuthStore((s) => s.viewAsRole), me = useCurrentUser(), role = String(viewAs ?? me?.role ?? '')
  return useMemo(() => {
    const may = new Set<KlTab | 'hbl' | 'bill'>()
    // whose job the House BL is (as on My work): everybody's but the containers person's
    if (admin || can('home.card.missing.view') || !can('rb.container.repairs.use')) may.add('hbl')
    if (can('kl.dnd.view')) may.add('dnd')
    if (tabs.has('container') && (dates || can('kb.container.use'))) may.add('container')
    if (tabs.has('lifecycle') && (can('kb.documents.use') || can('kl.do_desk.use'))) may.add('documents')
    if (can('kl.do_desk.use')) may.add('do_desk')
    if (tabs.has('invoicing') && (can('kb.invoicing.use') || can('acc.invoice.create.use'))) {
      may.add('invoicing')
      if (seesAmounts && (['admin', 'finance', 'management'].includes(role) || can('acc.invoices.view'))) may.add('bill') // the test the Invoicing tab itself uses for its forms
    }
    if (canEdit) { may.add('lifecycle'); if (tabs.has('shipment')) may.add('shipment') }
    return may
  }, [tabs, can, canEdit, dates, admin, seesAmounts, role])
}
