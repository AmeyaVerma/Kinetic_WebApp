import { DueRow } from '../ops/DueRow'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { readAll } from '../../lib/readAll'
import { useAccess } from '../../lib/access'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { Card } from '../ops/ui'
import { arrivalWords, isoDay, todayIso } from '../ops/format'
import { FREIGHT_LEAD_DAYS, FREIGHT_STEP_CODES, freightNotRaised, lateWords, type FreightDueRow, type FreightShip } from '../../lib/freightDue'
import { billsFreight } from '../../lib/billType'
import { NoEtaNote } from '../ops/NoEtaNote'

/**
 * "Freight invoices not raised" (Ameya, 21 Dec: on Invoicing and Home). Live bookings whose freight invoice was due to the customer
 * 15 days before the ETA at POD and has not been ticked as raised in Lifecycle yet, most overdue first; each row opens the booking's Invoicing tab.
 * The rules are in lib/freightDue.ts. Reads only ids, names, dates and Lifecycle ticks, never an amount.
 */
export type FreightDue = { rows: FreightDueRow[]; noEta: number; noEtaShips?: { id: string; ref: string }[] }

/** Who may see the card: the people who see a booking's Invoicing tab (the same rule as the booking page). */
export function useCanSeeInvoices(): boolean {
  const me = useCurrentUser()
  const asRole = useAuthStore((s) => s.viewAsRole)
  const access = useAccess()
  const role = String(asRole ?? me?.role)
  return ['admin', 'finance', 'management'].includes(role) || (role === 'staff' && access.can('acc.invoices.view'))
}

const s = (v: unknown): string => (v == null ? '' : String(v).trim())

export async function loadFreightDue(): Promise<FreightDue | null> {
  const ships = await readAll((from, to) => supabase.from('ff_shipments')
    .select('id, ref, booking_type, customer_name, vessel_name, voyage_no, destination, pod_eta, eta, hbl_freight_terms, on_hold, workflow_status, lc_closed, closed_at')
    .eq('is_test', false).is('deleted_at', null).is('parent_id', null).is('closed_at', null)
    .order('created_at', { ascending: false }).order('id').range(from, to))
  if (ships.error) return null
  const all: FreightShip[] = ships.data.map((r) => ({
    id: s(r.id), ref: s(r.ref), type: s(r.booking_type), customer: s(r.customer_name), vessel: s(r.vessel_name), voyage: s(r.voyage_no), pod: s(r.destination),
    eta: isoDay((r.pod_eta ?? r.eta ?? null) as string | null), hblTerms: (r.hbl_freight_terms ?? null) as string | null,
    onHold: !!r.on_hold, cancelled: r.workflow_status === 'Cancelled', closed: !!r.lc_closed || !!r.closed_at,
  }))
  const today = todayIso()
  // only the bookings that would show (due by today, or no ETA) need their invoices read
  const first = freightNotRaised(all, new Set(), today)
  const due = new Set(first.rows.map((r) => r.id))
  const ask = all.filter((x) => due.has(x.id) || (!x.eta && !x.cancelled && !x.closed && !x.onHold)).map((x) => x.id)
  const raised = new Set<string>()
  // Ameya (21 Dec): a booking stays on the card until "Freight invoice raised to customer" is ticked (or skipped) in Lifecycle;
  // an invoice with a freight line alone does not take it off
  const steps = await supabase.from('lifecycle_steps').select('id').in('code', FREIGHT_STEP_CODES)
  if (steps.error) return null
  const stepIds = ((steps.data as { id: string }[] | null) ?? []).map((x) => x.id)
  for (let i = 0; stepIds.length && i < ask.length; i += 150) {
    const tk = await supabase.from('ff_lifecycle_ticks').select('ff_shipment_id').in('step_id', stepIds).in('ff_shipment_id', ask.slice(i, i + 150)).is('unticked_at', null)
    if (tk.error) return null
    for (const t of (tk.data as { ff_shipment_id: string }[] | null) ?? []) raised.add(t.ff_shipment_id)
  }
  const out = freightNotRaised(all, raised, today), bills = new Map<string, Parameters<typeof billsFreight>[0]>()
  // said on the line, not decided by it: the invoice is made, only the step is open. Unread, the line stays as it is
  for (let i = 0; i < out.rows.length; i += 100) {
    const inv = await supabase.from('invoices').select('ff_shipment_id, bill_type, doc_kind, status, deleted_at, invoice_lines(particulars)').eq('type', 'AR').in('ff_shipment_id', out.rows.slice(i, i + 100).map((r) => r.id))
    for (const x of (inv.data as (Parameters<typeof billsFreight>[0][number] & { ff_shipment_id: string })[] | null) ?? []) bills.set(x.ff_shipment_id, [...(bills.get(x.ff_shipment_id) ?? []), x])
  }
  return { ...out, rows: out.rows.map((r) => ({ ...r, made: billsFreight(bills.get(r.id) ?? []) })) }
}

/** undefined while loading, null when this person cannot see invoices or the read failed (the card then hides). */
export function useFreightNotRaised(enabled = true): FreightDue | null | undefined {
  const canSee = useCanSeeInvoices()
  const on = enabled && canSee
  const [data, setData] = useState<FreightDue | null | undefined>(undefined)
  useEffect(() => {
    if (!on) { setData(null); return }
    let live = true
    void loadFreightDue().then((d) => { if (live) setData(d) }, () => { if (live) setData(null) })
    return () => { live = false }
  }, [on])
  return on ? data : null
}

/** The card. compact (Home): the five most overdue and a link to the rest on Invoicing. */
export function FreightNotRaisedCard({ data, compact = false, className = '', allTo }: { data: FreightDue | null | undefined; compact?: boolean; className?: string; /** Where the rest are listed, when it is not Invoicing (the simple view's Bookings). */ allTo?: string }) {
  if (data === null) return null
  const rows = data?.rows
  const shown = compact ? rows?.slice(0, 5) : rows
  const more = rows && shown ? rows.length - shown.length : 0
  const overdue = rows?.filter((r) => r.late > 0).length ?? 0
  return (
    <Card className={className}
      title={<span className="inline-flex items-center gap-2">Freight invoices not raised{rows && rows.length > 0 && <span className={`rkc-pill rkc-pill-${overdue ? 'danger' : 'warn'}`}>{rows.length}</span>}</span>}
      right={<span className="text-xs text-text-muted">Due {FREIGHT_LEAD_DAYS} days before ETA at POD</span>}>
      <div className="rkc-pad" data-testid="freight-not-raised">
        {!shown ? (
          <div aria-busy="true"><span className="shimmer block h-10 rounded-chip" /><span className="shimmer mt-2 block h-10 rounded-chip" /></div>
        ) : !shown.length ? (
          <p className="rkc-muted">Every freight invoice due so far has been raised.</p>
        ) : (
          <ul className={`rkc-week-list !mt-0${compact ? '' : ' max-h-[420px] overflow-y-auto'}`}>
            {shown.map((r) => (
              <li key={r.id}><DueRow r={r} to={`/freight/${r.id}?tab=invoicing`} title={allTo ? 'Open the booking' : "Open the booking's Invoicing tab"} words={lateWords(r.late)} arrival={arrivalWords(r.eta)} wide={!compact} /></li>
            ))}
          </ul>
        )}
        {(more > 0 || (data && data.noEta > 0)) && (
          <p className="rkc-note">
            <NoEtaNote ships={data?.noEtaShips} one="open booking" />{' '}
            {more > 0 && <Link to={allTo ?? '/accounts'} className="rkc-link !ml-0">All {rows!.length} on {allTo ? 'Bookings' : 'Invoicing'}</Link>}
          </p>
        )}
      </div>
    </Card>
  )
}
