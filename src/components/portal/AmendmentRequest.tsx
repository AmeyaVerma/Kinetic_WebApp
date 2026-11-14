import { useCallback, useEffect, useState } from 'react'
import { PencilLine } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Badge, type BadgeTone } from '../ui/Badge'
import { Field, Select, TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import type { PortalBooking } from '../../lib/portal'

/** Fields a customer or agent may ask to change after a booking is approved. */
const FIELDS: { key: string; label: string; type?: string }[] = [
  { key: 'etd', label: 'ETD', type: 'date' },
  { key: 'eta', label: 'ETA', type: 'date' },
  { key: 'pol', label: 'Port of loading' },
  { key: 'pod', label: 'Port of discharge' },
  { key: 'shipper', label: 'Shipper' },
  { key: 'consignee', label: 'Consignee' },
  { key: 'notify_party', label: 'Notify party' },
  { key: 'commodity', label: 'Commodity' },
  { key: 'packages', label: 'Packages', type: 'number' },
  { key: 'gross_weight_kg', label: 'Gross weight (kg)', type: 'number' },
]

interface Amendment {
  id: string
  booking_id: string
  status: 'Pending' | 'Approved' | 'Rejected'
  reason: string
  changes: Record<string, { from: unknown; to: unknown }>
  reject_reason: string | null
  created_at: string
}
const TONE: Record<Amendment['status'], BadgeTone> = { Pending: 'attention', Approved: 'success', Rejected: 'danger' }
const show = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : String(v))

/**
 * Ask to change a booking after it exists (REQ-130). The booking does not change
 * until Kinetic approves; the request keeps the old and new value of each field.
 */
export function AmendmentRequest({ bookings }: { bookings: PortalBooking[] }) {
  const [bookingId, setBookingId] = useState(bookings[0]?.id ?? '')
  const [field, setField] = useState(FIELDS[0].key)
  const [value, setValue] = useState('')
  const [reason, setReason] = useState('')
  const [rows, setRows] = useState<Amendment[]>([])
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [busy, setBusy] = useState(false)
  const def = FIELDS.find((f) => f.key === field) ?? FIELDS[0]

  const load = useCallback(async () => {
    const { data } = await supabase.from('booking_amendments').select('id, booking_id, status, reason, changes, reject_reason, created_at').order('created_at', { ascending: false })
    setRows((data as Amendment[]) ?? [])
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const send = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setInfo('')
    setBusy(true)
    const v = def.type === 'number' ? Number(value) : value
    const { error: err } = await supabase.rpc('request_booking_amendment', { p_booking: bookingId, p_reason: reason, p_changes: { [field]: v } })
    setBusy(false)
    if (err) return setError(err.message)
    setInfo('Sent for approval. The booking stays as it is until it is approved.')
    setValue('')
    setReason('')
    await load()
  }

  const ref = (id: string) => bookings.find((b) => b.id === id)?.bookingRef ?? ''

  return (
    <Card className="p-5">
      <h3 className="flex items-center gap-2 text-[15px] font-semibold"><PencilLine size={16} /> Ask to change a booking</h3>
      <form onSubmit={send} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Booking">
          <Select value={bookingId} onChange={(e) => setBookingId(e.target.value)}>
            {bookings.map((b) => <option key={b.id} value={b.id}>{b.bookingRef}</option>)}
          </Select>
        </Field>
        <Field label="What to change">
          <Select value={field} onChange={(e) => { setField(e.target.value); setValue('') }}>
            {FIELDS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
          </Select>
        </Field>
        <Field label="New value"><TextInput type={def.type ?? 'text'} value={value} onChange={(e) => setValue(e.target.value)} required /></Field>
        <Field label="Why"><TextInput value={reason} onChange={(e) => setReason(e.target.value)} required /></Field>
        <div className="sm:col-span-2"><Button type="submit" disabled={busy || !bookingId} className="disabled:opacity-50">{busy ? 'Sending…' : 'Send amendment request'}</Button></div>
      </form>
      {error && <p className="mt-2 text-xs text-accent-coral">{error}</p>}
      {info && <p className="mt-2 text-xs text-primary">{info}</p>}
      <div className="mt-5 space-y-2">
        {rows.map((r) => (
          <div key={r.id} className="border-b border-line pb-2 text-xs last:border-0">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-heading">{ref(r.booking_id)} · {r.reason}</span>
              <Badge tone={TONE[r.status]} label={r.status} />
            </div>
            {Object.entries(r.changes).map(([k, c]) => (
              <p key={k} className="text-muted">{FIELDS.find((f) => f.key === k)?.label ?? k}: <span className="line-through">{show(c.from)}</span> → {show(c.to)}</p>
            ))}
            {r.reject_reason && <p className="text-accent-coral">Rejected: {r.reject_reason}</p>}
          </div>
        ))}
      </div>
    </Card>
  )
}
