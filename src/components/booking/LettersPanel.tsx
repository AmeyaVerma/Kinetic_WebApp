import { useEffect, useMemo, useState } from 'react'
import { fmtDate } from '../../lib/dates'
import { supabase } from '../../lib/supabaseClient'
import { useDataStore } from '../../store/useDataStore'
import type { Booking } from '../../lib/types'

const d = (s?: string | null) => (s ? fmtDate(s) : '—')

/** K14: booking confirmation for the customer (a PDF on our letterhead) and a pre-alert email draft for the destination agent. Nothing is sent from here. */
export function LettersPanel({ booking }: { booking: Booking }) {
  const { agents } = useDataStore()
  const [depot, setDepot] = useState<{ name: string; city: string | null } | null>(null)
  const depotId = booking.depotId ?? booking.emptyYardId
  useEffect(() => {
    if (!depotId) { setDepot(null); return }
    void supabase.from('empty_depots').select('name, city').eq('id', depotId).maybeSingle().then(({ data }) => setDepot((data as never) ?? null))
  }, [depotId])
  const agent = useMemo(() => agents.find((a) => a.id === booking.destinationAgentId), [agents, booking.destinationAgentId])
  const contact = agent?.contacts?.find((c) => c.email)

  const have = (rows: [string, string | null | undefined][]) => rows.filter((r): r is [string, string] => !!r[1]?.trim())
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const saveConfirmation = async () => {
    setBusy(true); setErr('')
    try {
      const [{ confirmationBlob }, { downloadPdf }] = await Promise.all([import('../../lib/pdf/kinetic/klLetterPdf'), import('../../lib/pdf/docVersions')])
      const day = (s?: string | null) => (s ? fmtDate(s) : '')
      downloadPdf(await confirmationBlob({
        bookingRef: booking.bookingRef, customer: booking.bookingPartyName ?? '',
        rows: have([
          ['Customer', booking.bookingPartyName], ['Shipping line', booking.shippingLine],
          ['Vessel / voyage', [booking.vesselName, booking.voyageNo].filter(Boolean).join(' / ')], ['Containers', booking.containerQty && booking.containerType ? `${booking.containerQty} x ${booking.containerType}` : ''],
          ['Port of loading', booking.pol], ['Port of discharge', booking.pod], ['ETD', day(booking.etd)], ['ETA', day(booking.eta)],
          ['Empty pickup depot', depot ? `${depot.name}${depot.city ? `, ${depot.city}` : ''}` : ''], ['Gate opens', day(booking.plannedGateOpen)],
        ]),
        cutoffs: have([['SI cut-off', day(booking.plannedSiCutoff)], ['VGM cut-off', day(booking.plannedVgmCutoff)], ['CY cut-off', day(booking.plannedCyCutoff)]]),
      }), `${booking.bookingRef}_BOOKING_CONFIRMATION.pdf`)
    } catch (e) { setErr(e instanceof Error ? e.message : 'The PDF could not be made. Try again.') }
    setBusy(false)
  }

  const preAlert = () => {
    const subject = `Pre-alert: ${booking.bookingRef}, ${booking.pol} to ${booking.pod}, ETA ${d(booking.eta)}`
    const body = [
      `Dear ${contact?.name ?? agent?.displayName ?? 'Sir or Madam'},`, '',
      `Please find the pre-alert for booking ${booking.bookingRef}.`,
      `Vessel / voyage: ${[booking.vesselName, booking.voyageNo].filter(Boolean).join(' / ') || '—'}`,
      `Route: ${booking.pol} to ${booking.pod}`,
      `ETD ${d(booking.etd)}, ETA ${d(booking.eta)}`,
      `Containers: ${booking.containerQty} x ${booking.containerType}`,
      `MBL: ${booking.mblNo ?? '—'}`, '',
      'Attach before sending: BL draft, manifest, invoice and packing list.', '', 'Regards',
    ].join('\n')
    window.location.href = `mailto:${contact?.email ?? ''}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
  }

  const customerUpdate = () => {
    const subject = `Shipment update: ${booking.bookingRef}, ${booking.pol} to ${booking.pod}`
    const body = [
      `Dear ${booking.bookingPartyName || 'Sir or Madam'},`, '',
      `Update on your booking ${booking.bookingRef}:`,
      `Status: ${booking.workflowStatus ?? 'Booked'}`,
      `Vessel / voyage: ${[booking.vesselName, booking.voyageNo].filter(Boolean).join(' / ') || '—'}`,
      `Route: ${booking.pol} to ${booking.pod}`,
      `ETD ${d(booking.etd)}, ETA ${d(booking.eta)}`, '', 'Please contact us for any change.', '', 'Regards',
    ].join('\n')
    window.location.href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
  }

  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">Letters</p>
      <div className="flex flex-wrap items-center gap-2">
        <button className="h-9 rounded-btn border border-line bg-surface px-3 text-sm font-semibold" disabled={busy} onClick={() => void saveConfirmation()}>{busy ? 'Making the PDF…' : 'Booking confirmation (PDF)'}</button>
        <button className="h-9 rounded-btn border border-line bg-surface px-3 text-sm font-semibold" onClick={preAlert}>Pre-alert email draft for destination agent</button>
        <button className="h-9 rounded-btn border border-line bg-surface px-3 text-sm font-semibold" onClick={customerUpdate}>Shipment update email draft for customer</button>
      </div>
      {err && <p role="alert" className="text-xs text-danger">{err}</p>}
      <p className="text-xs text-muted">Nothing is sent from here. The email opens in your mail program: attach the BL draft, manifest and invoices yourself.</p>
    </div>
  )
}
