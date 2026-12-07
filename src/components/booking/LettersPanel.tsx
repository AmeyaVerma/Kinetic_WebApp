import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useDataStore } from '../../store/useDataStore'
import type { Booking } from '../../lib/types'

const d = (s?: string | null) => (s ? new Date(s).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—')
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string)

/** K14: booking confirmation for the customer (prints / saves as PDF from the browser) and a pre-alert email draft for the destination agent. Nothing is sent from here. */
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

  const rows: [string, string][] = [
    ['Booking number', booking.bookingRef],
    ['Customer', booking.bookingPartyName],
    ['Shipping line', booking.shippingLine ?? '—'],
    ['Vessel / voyage', [booking.vesselName, booking.voyageNo].filter(Boolean).join(' / ') || '—'],
    ['Port of loading', booking.pol || '—'],
    ['Port of discharge', booking.pod || '—'],
    ['ETD', d(booking.etd)],
    ['ETA', d(booking.eta)],
    ['Containers', `${booking.containerQty} x ${booking.containerType}`],
    ['Empty pickup depot', depot ? `${depot.name}${depot.city ? `, ${depot.city}` : ''}` : '—'],
    ['Gate opens', d(booking.plannedGateOpen)],
    ['SI cut-off', d(booking.plannedSiCutoff)],
    ['VGM cut-off', d(booking.plannedVgmCutoff)],
    ['CY cut-off', d(booking.plannedCyCutoff)],
  ]

  const printConfirmation = () => {
    const w = window.open('', '_blank')
    if (!w) return
    w.document.write(`<!doctype html><title>Booking confirmation ${esc(booking.bookingRef)}</title><style>body{font:14px Arial;margin:40px;color:#111}h1{font-size:20px}table{border-collapse:collapse;width:100%;margin-top:16px}td{border:1px solid #ccc;padding:8px}td:first-child{background:#f3f4f6;width:35%;font-weight:600}p{margin-top:24px;font-size:12px;color:#555}</style><h1>Booking confirmation</h1><table>${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table><p>Please deliver the cargo within the cut-off dates above. Late arrival may mean the container is rolled to the next sailing.</p><script>setTimeout(()=>window.print(),300)</script>`)
    w.document.close()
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
        <button className="h-9 rounded-btn border border-line bg-surface px-3 text-sm font-semibold" onClick={printConfirmation}>Booking confirmation (print or save as PDF)</button>
        <button className="h-9 rounded-btn border border-line bg-surface px-3 text-sm font-semibold" onClick={preAlert}>Pre-alert email draft for destination agent</button>
        <button className="h-9 rounded-btn border border-line bg-surface px-3 text-sm font-semibold" onClick={customerUpdate}>Shipment update email draft for customer</button>
      </div>
      <p className="text-xs text-muted">Nothing is sent from here. The email opens in your mail program: attach the BL draft, manifest and invoices yourself.</p>
    </div>
  )
}
