import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { readAll } from '../../lib/readAll'
import { useAccess } from '../../lib/access'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { Card } from '../ops/ui'
import { fmtDay, isoDay, plural, todayIso } from '../ops/format'
import { FREIGHT_LEAD_DAYS, FREIGHT_STEP_CODES, freightNotRaised, lateWords, type FreightDueRow, type FreightShip } from '../../lib/freightDue'

/**
 * "Freight invoices not raised" (Ameya, 21 Dec: on Invoicing and Home). Live bookings whose freight invoice was due to the customer
 * 11 days before the ETA at POD and has not been ticked as raised in Lifecycle yet, most overdue first; each row opens the booking's Invoicing tab.
 * The rules are in lib/freightDue.ts. Reads only ids, names, dates and Lifecycle ticks, never an amount.
 */
export type FreightDue = { rows: FreightDueRow[]; noEta: number }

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
  return freightNotRaised(all, raised, today)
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
export function FreightNotRaisedCard({ data, compact = false, className = '', allTo, headed = false }: { /** Under a heading that already says when it is due (Home). */ headed?: boolean; data: FreightDue | null | undefined; compact?: boolean; className?: string; /** Where the rest are listed, when it is not Invoicing (the simple view's Bookings). */ allTo?: string }) {
  if (data === null) return null
  const rows = data?.rows
  const shown = compact ? rows?.slice(0, 5) : rows
  const more = rows && shown ? rows.length - shown.length : 0
  const overdue = rows?.filter((r) => r.late > 0).length ?? 0
  return (
    <Card className={className}
      title={<span className="inline-flex items-center gap-2">Freight invoices not raised{rows && rows.length > 0 && <span className={`rkc-pill rkc-pill-${overdue ? 'danger' : 'warn'}`}>{rows.length}</span>}</span>}
      right={headed ? undefined : <span className="text-xs text-text-muted">Due {FREIGHT_LEAD_DAYS} days before ETA at POD</span>}>
      <div className="rkc-pad" data-testid="freight-not-raised">
        {!shown ? (
          <div aria-busy="true"><span className="shimmer block h-10 rounded-chip" /><span className="shimmer mt-2 block h-10 rounded-chip" /></div>
        ) : !shown.length ? (
          <p className="rkc-muted">Every freight invoice due so far has been raised.</p>
        ) : (
          <ul className={`rkc-week-list !mt-0${compact ? '' : ' max-h-[420px] overflow-y-auto'}`}>
            {shown.map((r) => (
              <li key={r.id}>
                <Link to={`/freight/${r.id}?tab=invoicing`} className="rkc-week-row" title={allTo ? 'Open the booking' : "Open the booking's Invoicing tab"}
                  style={{ gridTemplateColumns: '76px minmax(0, 1fr) auto' }}>
                  <span className="rkc-week-when">ETA<br />{fmtDay(r.eta, true)}</span>
                  <span className="min-w-0">
                    <span className="rkc-week-title sm:truncate">{r.ref}{r.customer ? ` · ${r.customer}` : ''}</span>
                    <span className="rkc-action-sub sm:truncate">
                      {[[r.vessel, r.voyage].filter(Boolean).join(' ') || 'Vessel not set', r.pod || 'POD not set', r.toEta < 0 ? 'ETA passed' : r.toEta === 0 ? 'arrives today' : `${plural(r.toEta, 'day')} to ETA`].join(' · ')}
                    </span>
                  </span>
                  <span className={`rkc-pill rkc-pill-${r.late > 0 ? 'danger' : 'warn'}`}>{lateWords(r.late)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {(more > 0 || (data && data.noEta > 0)) && (
          <p className="rkc-note">
            {data && data.noEta > 0 ? `${plural(data.noEta, 'open booking')} with no ETA at POD not checked yet.` : ''}
            {more > 0 && <Link to={allTo ?? '/accounts'} className="rkc-link">All {rows!.length} on {allTo ? 'Bookings' : 'Invoicing'}</Link>}
          </p>
        )}
      </div>
    </Card>
  )
}
