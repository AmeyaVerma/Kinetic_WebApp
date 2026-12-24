import { useLineTracking } from '../../lib/lineTracking'
import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Badge } from '../ui/Badge'
import { INVOICE_TONE } from '../../lib/statusTone'
import { fmtDate } from '../../lib/dates'
import { money } from '../../lib/invoiceCalc'
import type { FfShipment } from '../../lib/types'
import { BookingActivity } from './BookingActivity'
import { Loading } from '../ui/Loading'
import { containersLabel } from '../../lib/rksBookingStatus'
import { stepCountText, useLifecycleProgress } from '../../lib/lifecycleProgress'

interface Inv {
  id: string
  erp_ref: string | null
  invoice_no: string | null
  doc_kind: string
  status: string
  currency: string
  grand_total: number | null
  zoho_status: string | null
  invoice_date: string
}

const Fact = ({ label, value }: { label: string; value: string | null | undefined }) => (
  <div className="rounded-btn border border-line bg-surface-2/40 px-3 py-2">
    <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">{label}</p>
    <p className="mt-0.5 text-sm text-heading">{value || ''}</p>
  </div>
)

/** Spec I2: replaces the old Credit hold. A warning only: the customer has an overdue tax invoice. */
function OverdueChip({ partyId }: { partyId: string | null }) {
  const [info, setInfo] = useState<{ count: number | null; amount: number; invoices: string } | null>(null)
  useEffect(() => {
    if (!partyId) return
    void supabase.rpc('customer_overdue', { p_party: partyId }).then(({ data }) => {
      // SQL 3331 (F20): someone without booking or invoice rights only learns that there is something overdue
      const d = data as { overdue?: boolean; count?: number; amount?: number; invoices?: string } | null
      setInfo(d && ((d.count ?? 0) > 0 || d.overdue) ? { count: d.count ?? null, amount: d.amount ?? 0, invoices: d.invoices ?? '' } : null)
    })
  }, [partyId])
  return (
    <div className="rounded-btn border border-line bg-surface-2/40 px-3 py-2">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">Overdue</p>
      <p className="mt-0.5 text-sm">
        {info ? <span title={info.invoices} className="rounded-badge bg-ers px-2 py-0.5 text-xs font-semibold text-er">{info.count === null ? 'Has overdue invoices' : `${info.count} overdue · ${info.amount.toLocaleString()}`}</span> : <span className="text-heading">None</span>}
      </p>
    </div>
  )
}

/** G2: other live bookings on the same vessel, for the same customer or from the same POL. Read only, test bookings left out. */
function RelatedBookings({ f }: { f: FfShipment }) {
  const [rows, setRows] = useState<{ id: string; ref: string; why: string }[] | null>(null)
  useEffect(() => {
    if (!f.dbId) return
    let live = true
    void supabase.from('ff_shipments').select('id, ref, vessel_name, booking_party_id, port_of_loading').is('deleted_at', null).eq('is_test', false).neq('id', f.dbId).order('created_at', { ascending: false }).limit(2000)
      .then(({ data }) => {
        if (!live) return
        const out: { id: string; ref: string; why: string }[] = []
        for (const r of (data as { id: string; ref: string; vessel_name: string | null; booking_party_id: string | null; port_of_loading: string | null }[]) ?? []) {
          const why = [f.vesselName && r.vessel_name === f.vesselName ? 'same vessel' : '', f.bookingPartyId && r.booking_party_id === f.bookingPartyId ? 'same customer' : '', f.portOfLoading && r.port_of_loading === f.portOfLoading ? 'same POL' : ''].filter(Boolean)
          if (why.length) out.push({ id: r.id, ref: r.ref, why: why.join(', ') })
        }
        setRows(out.slice(0, 8))
      })
    return () => { live = false }
  }, [f.dbId, f.vesselName, f.bookingPartyId, f.portOfLoading])
  if (!rows || rows.length === 0) return null
  return (
    <div className="border-t border-line pt-4">
      <p className="mb-2 text-sm font-semibold text-ink">Related bookings</p>
      <ul className="space-y-1 text-[13px]">{rows.map((r) => <li key={r.id}><a className="text-link hover:underline" href={`/freight/${r.id}`}>{r.ref}</a> <span className="text-muted">({r.why})</span></li>)}</ul>
    </div>
  )
}

/** The first thing a shipment shows: what it is, where it stands and what has been invoiced. Everything here is read, not edited. */
export function FfOverviewTab({ shipment: f, onOpenInvoicing, canSeeInvoices }: { shipment: FfShipment; onOpenInvoicing: () => void; canSeeInvoices: boolean }) {
  const [inv, setInv] = useState<Inv[] | null>(null)
  // G2: "Track vessel" shows once the vessel master has a tracking link (migration 0552)
  const [trackUrl, setTrackUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!f.vesselName) { setTrackUrl(null); return }
    void supabase.from('vessels').select('tracking_url').eq('name', f.vesselName).not('tracking_url', 'is', null).limit(1).maybeSingle().then(({ data, error }) => setTrackUrl(!error && data && /^https?:\/\//i.test((data as { tracking_url: string }).tracking_url) ? (data as { tracking_url: string }).tracking_url : null))
  }, [f.vesselName])
  const lineTrack = useLineTracking()
  const lineUrl = lineTrack(f.lineName, f.mblNo)
  const lp = useLifecycleProgress(f.dbId, f.bookingType) // F3: the same count as the header and the Lifecycle tab
  useEffect(() => {
    if (!f.dbId || !canSeeInvoices) return
    void supabase
      .from('invoices')
      .select('id, erp_ref, invoice_no, doc_kind, status, currency, grand_total, zoho_status, invoice_date')
      .eq('ff_shipment_id', f.dbId)
      .order('created_at', { ascending: false })
      .then(({ data }) => setInv((data as Inv[]) ?? []))
  }, [f.dbId, canSeeInvoices])

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold text-ink">Details</p>
        <button type="button" onClick={() => window.print()} className="print:hidden rounded-input border border-line px-2.5 py-1 text-xs font-medium text-heading hover:bg-surface-2" title="Print this page, or save it as a PDF from the print window">Print / save as PDF</button>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Fact label="Customer" value={f.customerName} />
        <Fact label="Shipper" value={f.shipper} />
        <Fact label="Consignee" value={f.consignee} />
        <Fact label="Notify party" value={f.notifyParty} />
        <Fact label="Mode" value={f.mode} />
        <Fact label="Origin" value={f.origin} />
        <Fact label="Destination" value={f.destination} />
        {f.bookingType && <Fact label="Import / Export" value={f.bookingType} />}
        <Fact label="Incoterm" value={f.incoterm} />
        {/* G2 B11: the Overview mirrors Shipment details; an empty field stays blank */}
        <Fact label="Free days" value={f.freeDays != null ? String(f.freeDays) : ''} />
        <Fact label="Packages" value={f.packages} />
        <Fact label="Gross weight (kg)" value={f.grossWeightKg} />
        <Fact label="Hazardous" value={f.hazmatStatus === 'Haz' ? 'Yes' : f.hazmatStatus === 'Non-Haz' ? 'No' : ''} />
        <Fact label="POL ETA" value={f.polEta ? fmtDate(f.polEta) : ''} />
        <Fact label="POL ETD" value={f.polEtd ? fmtDate(f.polEtd) : ''} />
        <Fact label="MBL no." value={f.mblNo} />
        <Fact label="HBL no." value={f.hblNo} />
        <Fact label="Seal numbers" value={[f.sealNo, f.customSealNo].filter(Boolean).join(' / ')} />
        {f.portOfLoading && <Fact label="Port of Loading" value={f.portOfLoading} />}
        {f.fpod && <Fact label="Final Destination" value={f.fpod} />}
        {f.mode !== 'Air' && <Fact label="Vessel / voyage" value={[f.vesselName, f.voyageNo].filter(Boolean).join(' / ')} />}
        {lineUrl && <div className="rounded-btn border border-line bg-surface-2/40 px-3 py-2"><p className="text-[10px] font-semibold uppercase tracking-wide text-muted">Track shipment</p><a className="mt-0.5 block text-sm text-link hover:underline" href={lineUrl} target="_blank" rel="noopener noreferrer">Open the line's tracking page</a></div>}
        {trackUrl && <div className="rounded-btn border border-line bg-surface-2/40 px-3 py-2"><p className="text-[10px] font-semibold uppercase tracking-wide text-muted">Track vessel</p><a className="mt-0.5 block text-sm text-link hover:underline" href={trackUrl} target="_blank" rel="noopener noreferrer">Open tracking</a></div>}
        {containersLabel(f) && <Fact label="Containers" value={containersLabel(f)} />}
        <Fact label="Agent" value={f.agentName} />
        <Fact label="Agent booking no." value={f.agentBookingNo} />
        <Fact label="Line" value={f.lineName} />
        <Fact label="Line booking no." value={f.lineBookingNo} />
        {f.podEta && <Fact label="POD ETA" value={fmtDate(f.podEta)} />}
        <Fact label="Stage" value={f.lcStage ?? f.stage} />
        {lp.ready && lp.total ? <Fact label="Lifecycle" value={stepCountText(lp.done, lp.total, lp.optional)} /> : null}
        <OverdueChip partyId={f.bookingPartyId ?? null} />
      </div>

      <RelatedBookings f={f} />
      <div className="border-t border-line pt-4">
        <p className="mb-3 text-sm font-semibold text-ink">Activity</p>
        <BookingActivity shipment={f} />
      </div>

      {canSeeInvoices && (
        <>
        <div>
          <div className="mb-2 flex items-center justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Invoices on this shipment</p>
            <button onClick={onOpenInvoicing} className="text-xs text-link hover:underline">Open Invoicing</button>
          </div>
          {inv === null ? (
            <Loading />
          ) : inv.length === 0 ? (
            <p className="text-xs text-muted">Nothing invoiced yet.</p>
          ) : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-[10px] uppercase tracking-wide text-muted">
                  <th className="py-1.5 font-medium">Number</th><th className="py-1.5 font-medium">Kind</th><th className="py-1.5 font-medium">Date</th>
                  <th className="py-1.5 font-medium">Status</th><th className="py-1.5 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {inv.map((r) => (
                  <tr key={r.id} className="border-t border-line">
                    <td className="py-2 font-mono">
                      <button onClick={onOpenInvoicing} className="text-link hover:underline">{r.erp_ref ?? r.invoice_no ?? '—'}</button>
                    </td>
                    <td className="py-2">{r.doc_kind}</td>
                    <td className="py-2">{fmtDate(r.invoice_date)}</td>
                    <td className="py-2"><Badge tone={INVOICE_TONE[r.status] ?? 'neutral'} label={r.status} /></td>
                    <td className="py-2 text-right font-mono">{r.grand_total === null ? '—' : `${r.currency} ${money(Number(r.grand_total))}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        </>
      )}
    </div>
  )
}
