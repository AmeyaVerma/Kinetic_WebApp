import { useEffect, useState, type ReactNode } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { suggestGstTreatment } from '../../lib/gstTreatment'
import type { BankRate, Hint } from '../../lib/invoiceHints'

/** Short lines beside a field of the invoice (package 063): they say what looks wrong while it is typed. No pop-up, nothing is stopped. */
export function FieldNote({ children, testId, right }: { children: ReactNode; testId?: string; right?: boolean }) {
  return <span role="status" data-testid={testId} className={`mt-1 block text-[12px] font-medium leading-snug text-amber-700 dark:text-amber-300 ${right ? 'ml-auto max-w-[120px] whitespace-normal text-right max-md:max-w-none' : ''}`}>{children}</span>
}
export function RateNote({ hint }: { hint: Hint | null }) {
  if (!hint) return null
  return hint.warn ? <FieldNote right testId="ex-rate-hint">{hint.text}</FieldNote>
    : <span data-testid="ex-rate-hint" className="ml-auto mt-1 block max-w-[120px] whitespace-normal text-right text-[12px] leading-snug text-muted max-md:max-w-none">{hint.text}</span>
}
/** The amber edge of a box that has such a line (a ring: the company themes set the border themselves). */
export const NOTED = 'ring-1 ring-amber-500'

export const todayIndia = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })

/** The dollar rate entered in Exchange rates, on the invoice date or the last one before it. */
export function useBankRate(date: string, on: boolean): BankRate | null {
  const [r, setR] = useState<BankRate | null>(null)
  const today = todayIndia(), upTo = /^\d{4}-\d{2}-\d{2}$/.test(date) && date < today ? date : today
  useEffect(() => {
    if (!on) return
    let live = true
    void Promise.resolve(supabase.from('fx_rates').select('rate_date, rate_inr').eq('currency', 'USD').lte('rate_date', upTo).order('rate_date', { ascending: false }).limit(1).maybeSingle())
      .then(({ data }) => { if (live) setR(data ? { rate: Number(data.rate_inr), on: String(data.rate_date) } : null) }, () => { if (live) setR(null) })
    return () => { live = false }
  }, [upTo, on])
  return on ? r : null
}

/** How many containers the booking has, counted as the approvers' check counts them; null when it has none or is not by container. */
export function useBookingBoxes(ffId: string | null, bookingId: string | null, on: boolean): number | null {
  const [n, setN] = useState<number | null>(null)
  useEffect(() => {
    setN(null)
    if (!on || !(ffId || bookingId)) return
    let live = true
    const digits = (v: unknown) => Number(/\d+/.exec(String(v ?? ''))?.[0] ?? 0)
    void (async () => {
      let c: number
      if (ffId) {
        const [{ data: s }, { count }] = await Promise.all([supabase.from('ff_shipments').select('mode, number_of_containers').eq('id', ffId).maybeSingle(), supabase.from('ff_containers').select('id', { count: 'exact', head: true }).eq('ff_shipment_id', ffId)])
        c = !s || (s.mode ?? 'Sea FCL') !== 'Sea FCL' ? 0 : count || digits(s.number_of_containers)
      } else {
        const [{ data: b }, { data: x }] = await Promise.all([supabase.from('bookings').select('container_qty').eq('id', bookingId!).maybeSingle(), supabase.from('booking_containers').select('container_id, release_reason').eq('booking_id', bookingId!)])
        c = new Set((x ?? []).filter((r) => !['swapped', 'unallocated'].includes(String(r.release_reason ?? ''))).map((r) => r.container_id)).size || digits(b?.container_qty)
      }
      if (live) setN(c || null)
    })().catch(() => undefined)
    return () => { live = false }
  }, [ffId, bookingId, on])
  return n
}

/** "Not registered for GST" said on the invoice itself: the same tick as Confirm no GSTIN on the party's page, for the people who may change a party. */
export function ConfirmNoGstin({ partyId, onDone }: { partyId: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const confirm = async () => {
    setBusy(true); setErr('')
    const { data: p } = await supabase.from('parties').select('gst_treatment, country, gstin, customer_type').eq('id', partyId).maybeSingle()
    const now = String(p?.gst_treatment ?? '')
    const treat = ['business_none', 'consumer'].includes(now) ? now : suggestGstTreatment({ country: p?.country ?? null, gstin: p?.gstin ?? null, customerType: p?.customer_type ?? null })
    const { data, error } = p ? await supabase.from('parties').update({ gst_treatment: treat, gst_none_confirmed_at: new Date().toISOString() }).eq('id', partyId).select('id') : { data: null, error: null }
    setBusy(false)
    if (error || !data?.length) return setErr(error?.message ?? 'Not saved: you cannot change this customer. Ask an Admin to confirm it.')
    onDone()
  }
  return <><button type="button" disabled={busy} data-testid="confirm-no-gstin" onClick={() => void confirm()} className="ml-2 underline disabled:opacity-60">{busy ? 'Saving…' : 'Not registered for GST: confirm it here'}</button>{err && <span role="alert" className="mt-1 block">{err}</span>}</>
}
