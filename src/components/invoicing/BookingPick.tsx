import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'

export interface PickedBooking { id: string; ref: string; partyId: string | null; customer: string | null; mode: string | null; origin: string | null; destination: string | null; /** a Kinetic NVOCC booking: its invoice is made on the booking itself */ nvocc?: boolean }
const COLS = 'id, ref, customer_name, customer_id, booking_party_id, mode, origin, destination'
const shape = (b: Record<string, string | null>): PickedBooking => ({
  id: String(b.id), ref: String(b.ref), customer: b.customer_name, mode: b.mode, origin: b.origin, destination: b.destination,
  partyId: b.booking_party_id ?? (/^[0-9a-f-]{36}$/i.test(b.customer_id ?? '') ? b.customer_id : null),
})
export async function bookingById(id: string): Promise<PickedBooking | null> {
  const { data } = await supabase.from('ff_shipments').select(COLS).eq('id', id).maybeSingle()
  return data ? shape(data as unknown as Record<string, string | null>) : null
}

/** An optional booking (Siddharth, 23 Dec: "he will have the option to choose a booking in there but not compulsory"). */
export function BookingPick({ value, onChange, className = '', nvocc = false }: { value: { ref: string } | null; onChange: (b: PickedBooking | null) => void; className?: string; /** Kinetic: NVOCC bookings are found too */ nvocc?: boolean }) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<PickedBooking[] | null>(null)
  useEffect(() => {
    const term = q.trim().replace(/[%_,()\\]/g, '')
    if (term.length < 2) { setHits(null); return }
    let live = true
    const t = setTimeout(() => void Promise.all([
      supabase.from('ff_shipments').select(COLS).is('deleted_at', null).or(`ref.ilike.%${term}%,customer_name.ilike.%${term}%`).order('created_at', { ascending: false }).limit(8),
      nvocc ? supabase.from('bookings').select('id, booking_ref, booking_party_name, booking_party_id, pol, pod').eq('module', 'nvocc').or(`booking_ref.ilike.%${term}%,booking_party_name.ilike.%${term}%`).order('created_at', { ascending: false }).limit(8) : null,
    ]).then(([a, b]) => { if (live) setHits([...((a.data ?? []) as unknown as Record<string, string | null>[]).map(shape),
      ...((b?.data ?? []) as unknown as Record<string, string | null>[]).map((n) => ({ id: String(n.id), ref: String(n.booking_ref), customer: n.booking_party_name, partyId: n.booking_party_id, mode: 'NVOCC', origin: n.pol, destination: n.pod, nvocc: true }))]) }), 250)
    return () => { live = false; clearTimeout(t) }
  }, [q, nvocc])
  if (value) return (
    <div className={`flex items-center justify-between gap-2 ${className}`} data-testid="booking-picked"><span className="truncate">{value.ref}</span>
      <button type="button" className="shrink-0 text-xs font-semibold text-link hover:underline" onClick={() => onChange(null)}>Remove</button></div>
  )
  return (
    <div className="relative">
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="None. Search to choose one" aria-label="Booking (optional)" data-testid="booking-pick" className={`w-full ${className}`} />
      {hits && (
        <ul className="absolute z-20 mt-1 max-h-64 w-full min-w-[16rem] overflow-y-auto rounded-btn border border-line bg-surface shadow-lg">
          {!hits.length && <li className="px-3 py-2 text-xs text-muted">No booking found.</li>}
          {hits.map((b) => <li key={b.id}><button type="button" className="w-full px-3 py-2 text-left text-[13px] hover:bg-hov" onClick={() => { setQ(''); setHits(null); onChange(b) }}><b className="font-semibold text-heading">{b.ref}</b>{b.nvocc && <span className="ml-2 text-xs text-muted">NVOCC</span>}<span className="block text-xs text-muted">{b.customer ?? 'No customer'}</span></button></li>)}
        </ul>
      )}
    </div>
  )
}
