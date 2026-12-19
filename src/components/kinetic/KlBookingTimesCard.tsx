import { useEffect, useState } from 'react'
import type { Booking } from '../../lib/types'
import { supabase } from '../../lib/supabaseClient'
import { isUuid } from '../../lib/uuid'
import { BkCard } from '../rks-booking/ui'
import { MasterPicker } from '../masters/MasterPicker'
import { BUSINESS_TYPES } from '../../pages/kinetic/strategy/klStrategy'
import { useAgentNames } from './KlPartiesCard'

/**
 * 19 Dec strategy data (SQL 1950), on a Kinetic NVOCC booking's Overview: booking request sent to the carrier and its confirmation,
 * the booking copy sent to the customer (each a date and time, India time), and how the business came in. These feed the
 * confirmation and turnaround numbers on the strategy dashboard and the agent scorecard. No money here.
 */
interface Row { request_sent_at: string | null; confirmed_at: string | null; booking_copy_sent_at: string | null; business_type: string | null; nominated_by_agent_id: string | null }
const toLocal = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(0, 16) : '')
const fromLocal = (v: string) => (v ? new Date(`${v}:00+05:30`).toISOString() : null)

export function KlBookingTimesCard({ booking }: { booking: Booking }) {
  const id = booking.dbId
  const agents = useAgentNames()
  const [row, setRow] = useState<Row | null>(null)
  const [off, setOff] = useState(false)
  const [msg, setMsg] = useState('')
  useEffect(() => {
    if (!isUuid(id)) return
    let live = true
    void Promise.resolve(supabase.from('bookings').select('request_sent_at, confirmed_at, booking_copy_sent_at, business_type, nominated_by_agent_id').eq('id', id).maybeSingle()).then(({ data, error }) => {
      if (!live) return
      if (error) { setOff(true); return }
      setRow((data as Row | null) ?? { request_sent_at: null, confirmed_at: null, booking_copy_sent_at: null, business_type: null, nominated_by_agent_id: null })
    })
    return () => { live = false }
  }, [id])
  if (off || !isUuid(id)) return null
  const save = async (patch: Partial<Row>) => {
    if (!row) return
    const next = { ...row, ...patch }
    if (next.request_sent_at && next.confirmed_at && next.confirmed_at < next.request_sent_at) { setMsg('The confirmation cannot be before the request.'); return }
    setRow(next)
    const { error } = await supabase.from('bookings').update(patch).eq('id', id!)
    setMsg(error ? `Not saved: ${error.message}` : 'Saved.')
    if (!error) window.setTimeout(() => setMsg(''), 2500)
  }
  const input = 'bk-input w-full'
  return (
    <BkCard title="Booking times and how it came in">
      {!row ? <p className="bk-muted text-[12px]">Reading…</p> : (
        <div className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="bk-label">Request sent to the carrier
            <input type="datetime-local" className={input} value={toLocal(row.request_sent_at)} onChange={(e) => void save({ request_sent_at: fromLocal(e.target.value) })} /></label>
          <label className="bk-label">Carrier's confirmation received
            <input type="datetime-local" className={input} value={toLocal(row.confirmed_at)} onChange={(e) => void save({ confirmed_at: fromLocal(e.target.value) })} /></label>
          <label className="bk-label">Booking copy sent to the customer
            <input type="datetime-local" className={input} value={toLocal(row.booking_copy_sent_at)} onChange={(e) => void save({ booking_copy_sent_at: fromLocal(e.target.value) })} /></label>
          <label className="bk-label">How the business came in
            <select className={input} value={row.business_type ?? ''} onChange={(e) => void save({ business_type: e.target.value || null, ...(e.target.value !== 'nominated_agent' ? { nominated_by_agent_id: null } : {}) })}>
              <option value="">Not set</option>
              {BUSINESS_TYPES.map((b) => <option key={b.key} value={b.key}>{b.label}</option>)}
            </select></label>
          {row.business_type === 'nominated_agent' && (
            <div className="bk-label">Agent who nominated it
              <MasterPicker master="agent" value={row.nominated_by_agent_id ? agents?.get(row.nominated_by_agent_id) ?? '' : ''}
                onPick={(p) => void save({ nominated_by_agent_id: p.id ?? null })} onClear={() => void save({ nominated_by_agent_id: null })} placeholder="Search an agent" /></div>
          )}
          <p className="bk-muted self-end text-[12px] sm:col-span-2 lg:col-span-4" role="status">{msg || 'India time. These feed the confirmation and turnaround numbers in Reports.'}</p>
        </div>
      )}
    </BkCard>
  )
}
