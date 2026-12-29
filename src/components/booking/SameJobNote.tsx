import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { sameJobDates } from '../../lib/bookingChecks'
import { bkDate, todayIst } from '../rks-booking/ui'

interface Place { id: string | null; name: string }
interface Found { ref: string; etd: string | null; made: string | null }
const low = (s: string | null | undefined) => (s ?? '').trim().toLowerCase()

/**
 * Review step of New booking: an open booking with the same customer (older ones hold only the name), Import or Export, POL and POD, and an ETD within 7 days. One amber line with a link.
 * A second equal booking is often right, so nothing is asked and nothing is stopped.
 */
export function SameJobNote({ kind, customer, direction, pol, pod, etd }: { kind: 'freight' | 'nvocc'; customer: Place; direction: string | null; pol: Place; pod: Place; etd: string }) {
  const [found, setFound] = useState<Found[]>([])
  useEffect(() => {
    setFound([])
    if (!customer.name || !direction || !pol.name || !pod.name) return
    let live = true
    void (async () => {
      const same = (id: string | null | undefined, name: string | null | undefined, p: Place) => (!!id && !!p.id && id === p.id) || (!!name && low(name) === low(p.name))
      let rows: Found[]
      if (kind === 'freight') {
        const { data } = await supabase.from('ff_shipments').select('ref, pol_etd, created_at, port_of_loading, port_of_loading_id, destination, destination_port_id, workflow_status, is_test, booking_party_id, customer_name')
          .eq('booking_type', direction).is('deleted_at', null).order('created_at', { ascending: false }).limit(500)
        rows = ((data as { ref: string; pol_etd: string | null; created_at: string; port_of_loading: string | null; port_of_loading_id: string | null; destination: string | null; destination_port_id: string | null; workflow_status: string | null; is_test: boolean | null; booking_party_id: string | null; customer_name: string | null }[] | null) ?? [])
          .filter((r) => same(r.booking_party_id, r.customer_name, customer) && !r.is_test && r.workflow_status !== 'Cancelled' && same(r.port_of_loading_id, r.port_of_loading, pol) && same(r.destination_port_id, r.destination, pod)).map((r) => ({ ref: r.ref, etd: r.pol_etd, made: r.created_at }))
      } else {
        const { data } = await supabase.from('bookings').select('booking_ref, etd, created_at, pol, pod, cancelled, voided, is_test, booking_party_id, booking_party_name')
          .eq('module', 'nvocc').eq('direction', direction).order('created_at', { ascending: false }).limit(500)
        rows = ((data as { booking_ref: string; etd: string | null; created_at: string; pol: string | null; pod: string | null; cancelled: boolean | null; voided: boolean | null; is_test: boolean | null; booking_party_id: string | null; booking_party_name: string | null }[] | null) ?? [])
          .filter((r) => same(r.booking_party_id, r.booking_party_name, customer) && !r.is_test && !r.cancelled && !r.voided && same(null, r.pol, pol) && same(null, r.pod, pod)).map((r) => ({ ref: r.booking_ref, etd: r.etd, made: r.created_at }))
      }
      if (live) setFound(rows.filter((r) => sameJobDates(etd, r, todayIst())).slice(0, 3))
    })().catch(() => undefined)
    return () => { live = false }
  }, [kind, customer.id, customer.name, direction, pol.id, pol.name, pod.id, pod.name, etd]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!found.length) return null
  return (
    <p className="bk-note bk-note-warn mt-3" role="status" data-testid="same-job">
      Looks like {found.map((r, i) => (
        <span key={r.ref}>{i ? ' and ' : ''}<Link to={`/${kind === 'freight' ? 'freight' : 'nvocc'}/${r.ref}`} target="_blank" className="bk-link font-semibold">{r.ref}</Link>{r.etd ? ` (ETD ${bkDate(r.etd)})` : ' (no ETD yet)'}</span>
      ))}: same customer, POL and POD, close in date. Open it to check. A second booking can still be made.
    </p>
  )
}
