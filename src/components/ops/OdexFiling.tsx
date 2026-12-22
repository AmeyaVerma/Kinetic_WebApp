import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { readAll } from '../../lib/readAll'
import { Card } from './ui'
import { fmtDay, isoDay, plural, todayIso } from './format'
import { ODEX_DONE_CODES, ODEX_LEAD_DAYS, odexChecked, odexLateWords, odexToFile, type OdexDueRow, type OdexShip } from '../../lib/odexFiling'

/**
 * "Shipments to be filed on Odex" (Ameya, 21 Dec: on Home beside the freight card, and in the Bookings header beside the paperwork
 * route). RKS sea imports from 11 days before the ETA at POD until "Filed on Odex" is ticked in Lifecycle; each row opens the
 * booking's Lifecycle tab. The rules are in lib/odexFiling.ts. Reads only ids, names, dates and step ticks, never an amount.
 */
export type OdexDue = { rows: OdexDueRow[]; noEta: number }

const s = (v: unknown): string => (v == null ? '' : String(v).trim())

async function loadOdexDue(): Promise<OdexDue | null> {
  const ships = await readAll((from, to) => supabase.from('ff_shipments')
    .select('id, ref, booking_type, mode, customer_name, vessel_name, voyage_no, destination, pod_eta, eta, on_hold, workflow_status, lc_closed, closed_at')
    .eq('is_test', false).is('deleted_at', null).is('parent_id', null).is('closed_at', null).eq('booking_type', 'Import')
    .order('created_at', { ascending: false }).order('id').range(from, to))
  if (ships.error) return null
  const all: OdexShip[] = ships.data.map((r) => ({
    id: s(r.id), ref: s(r.ref), type: s(r.booking_type), mode: s(r.mode), customer: s(r.customer_name), vessel: s(r.vessel_name), voyage: s(r.voyage_no),
    pod: s(r.destination), eta: isoDay((r.pod_eta ?? r.eta ?? null) as string | null),
    onHold: !!r.on_hold, cancelled: r.workflow_status === 'Cancelled', closed: !!r.lc_closed || !!r.closed_at,
  }))
  const today = todayIso()
  // only the bookings that would show (due by today, or no ETA) need their ticks read
  const first = odexToFile(all, new Set(), today)
  const due = new Set(first.rows.map((r) => r.id))
  const ask = all.filter((x) => due.has(x.id) || (!x.eta && odexChecked(x))).map((x) => x.id)
  const filed = new Set<string>()
  const steps = await supabase.from('lifecycle_steps').select('id').in('code', ODEX_DONE_CODES)
  if (steps.error) return null
  const stepIds = ((steps.data as { id: string }[] | null) ?? []).map((x) => x.id)
  for (let i = 0; stepIds.length && i < ask.length; i += 150) {
    // a ticked or skipped step counts, as on the freight card
    const tk = await supabase.from('ff_lifecycle_ticks').select('ff_shipment_id').in('step_id', stepIds).in('ff_shipment_id', ask.slice(i, i + 150)).is('unticked_at', null)
    if (tk.error) return null
    for (const t of (tk.data as { ff_shipment_id: string }[] | null) ?? []) filed.add(t.ff_shipment_id)
  }
  return odexToFile(all, filed, today)
}

/** undefined while loading, null when the read failed (the card then hides). */
export function useOdexFiling(enabled = true): OdexDue | null | undefined {
  const [data, setData] = useState<OdexDue | null | undefined>(undefined)
  useEffect(() => {
    if (!enabled) { setData(null); return }
    let live = true
    void loadOdexDue().then((d) => { if (live) setData(d) }, () => { if (live) setData(null) })
    return () => { live = false }
  }, [enabled])
  return enabled ? data : null
}

const etaWords = (r: OdexDueRow) => (r.toEta < 0 ? 'ETA passed' : r.toEta === 0 ? 'arrives today' : `${plural(r.toEta, 'day')} to ETA`)
const lifecycleLink = (id: string) => `/freight/${id}?tab=lifecycle`

/** Home: a card like Freight invoices not raised, the five most overdue, the rest in the Bookings header card. */
export function OdexFilingCard({ data, className = '', headed = false }: { /** Under a heading that already says when it is due (Home). */ headed?: boolean; data: OdexDue | null | undefined; className?: string }) {
  if (data === null) return null
  const rows = data?.rows
  const shown = rows?.slice(0, 5)
  const more = rows && shown ? rows.length - shown.length : 0
  const overdue = rows?.filter((r) => r.late > 0).length ?? 0
  return (
    <Card className={className}
      title={<span className="inline-flex items-center gap-2">Shipments to be filed on Odex{rows && rows.length > 0 && <span className={`rkc-pill rkc-pill-${overdue ? 'danger' : 'warn'}`}>{rows.length}</span>}</span>}
      right={headed ? undefined : <span className="text-xs text-text-muted">Due {ODEX_LEAD_DAYS} days before ETA at POD</span>}>
      <div className="rkc-pad" data-testid="odex-filing">
        {!shown ? (
          <div aria-busy="true"><span className="shimmer block h-10 rounded-chip" /><span className="shimmer mt-2 block h-10 rounded-chip" /></div>
        ) : !shown.length ? (
          <p className="rkc-muted">Every import due so far has been filed on Odex.</p>
        ) : (
          <ul className="rkc-week-list !mt-0">
            {shown.map((r) => (
              <li key={r.id}>
                <Link to={lifecycleLink(r.id)} className="rkc-week-row" style={{ gridTemplateColumns: '76px minmax(0, 1fr) auto' }} title="Open the booking's Lifecycle to tick Filed on Odex">
                  <span className="rkc-week-when">ETA<br />{fmtDay(r.eta, true)}</span>
                  <span className="min-w-0">
                    <span className="rkc-week-title sm:truncate">{r.ref}{r.customer ? ` · ${r.customer}` : ''}</span>
                    <span className="rkc-action-sub sm:truncate">
                      {[[r.vessel, r.voyage].filter(Boolean).join(' ') || 'Vessel not set', r.pod || 'POD not set', etaWords(r)].join(' · ')}
                    </span>
                  </span>
                  <span className={`rkc-pill rkc-pill-${r.late > 0 ? 'danger' : 'warn'}`}>{odexLateWords(r.late)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {(more > 0 || (data && data.noEta > 0)) && (
          <p className="rkc-note">
            {data && data.noEta > 0 ? `${plural(data.noEta, 'sea import')} with no ETA at POD not checked yet. ` : ''}
            {more > 0 && <Link to="/freight" className="rkc-link">All {rows!.length} on Bookings</Link>}
          </p>
        )}
      </div>
    </Card>
  )
}

/** Bookings header: a narrow glass card beside the paperwork route, every booking due in a short scrolling list. */
export function OdexFilingHero({ data }: { data: OdexDue | null | undefined }) {
  if (data === null) return null
  const rows = data?.rows
  const overdue = rows?.filter((r) => r.late > 0).length ?? 0
  return (
    <div className="bkj-odex" data-testid="journey-odex">
      <p className="bkj-label">To be filed on Odex</p>
      <div className="bkj-odex-head">
        <span className="bkj-big">{rows ? rows.length : '–'}</span>
        <span className={`bkj-sub${overdue ? ' bkj-sub-warn' : ''}`}>
          {!rows ? '' : !rows.length ? 'Nothing due' : overdue ? `${overdue} overdue` : 'Due today'}
          <br />Due {ODEX_LEAD_DAYS} days before ETA
        </span>
      </div>
      {rows && rows.length > 0 && (
        <ul className="bkj-odex-list">
          {rows.map((r) => (
            <li key={r.id}>
              <Link to={lifecycleLink(r.id)} className="bkj-odex-row" title={`${r.customer || r.ref} · ETA ${fmtDay(r.eta, true)} · ${etaWords(r)}. Opens Lifecycle to tick Filed on Odex`}>
                <span className="bkj-odex-ref">{r.ref}</span>
                <span className={`bkj-odex-late${r.late > 0 ? ' bkj-sub-warn' : ''}`}>{odexLateWords(r.late)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {data && data.noEta > 0 && <p className="bkj-sub bkj-odex-note">{plural(data.noEta, 'import')} with no ETA not checked</p>}
    </div>
  )
}
