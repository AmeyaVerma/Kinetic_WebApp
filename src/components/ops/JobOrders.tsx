import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { readAll } from '../../lib/readAll'
import { Card } from './ui'
import { arrivalWords, fmtDay, isoDay, plural, todayIso } from './format'
import { JOB_ORDER_LEAD_DAYS, JOB_ORDER_STEP_CODE, jobOrderChecked, jobOrderLateWords, jobOrdersToSend, type JobOrderDueRow, type JobOrderShip } from '../../lib/jobOrders'
import { NoEtaNote } from './NoEtaNote'

/**
 * "Job orders to be sent" (Ameya, 21 Dec: on Home beside the other due-date cards, and in the MNR header beside the container route).
 * RKS sea imports going to a CFS at the port (FPOD is the POD), from 15 days before the ETA at POD until "Job order sent to CFS" is
 * ticked in Lifecycle; each row opens the booking's Lifecycle tab. Rules in lib/jobOrders.ts. Reads only ids, names, dates and step ticks.
 * Same look as the Odex filing card (OdexFiling.tsx); the MNR column reuses its bkj-odex styles.
 */
export type JobOrdersDue = { rows: JobOrderDueRow[]; noEta: number; noEtaShips?: { id: string; ref: string }[] }

const s = (v: unknown): string => (v == null ? '' : String(v).trim())
const idOrNull = (v: unknown): string | null => (v == null || v === '' ? null : String(v))

async function loadJobOrdersDue(): Promise<JobOrdersDue | null> {
  const ships = await readAll((from, to) => supabase.from('ff_shipments')
    .select('id, ref, booking_type, mode, customer_name, vessel_name, voyage_no, destination, fpod, destination_port_id, fpod_port_id, pod_eta, eta, on_hold, workflow_status, lc_closed, closed_at')
    .eq('is_test', false).is('deleted_at', null).is('parent_id', null).is('closed_at', null).eq('booking_type', 'Import')
    .order('created_at', { ascending: false }).order('id').range(from, to))
  if (ships.error) return null
  const all: JobOrderShip[] = ships.data.map((r) => ({
    id: s(r.id), ref: s(r.ref), type: s(r.booking_type), mode: s(r.mode), customer: s(r.customer_name), vessel: s(r.vessel_name), voyage: s(r.voyage_no),
    pod: s(r.destination), fpod: s(r.fpod), podPortId: idOrNull(r.destination_port_id), fpodPortId: idOrNull(r.fpod_port_id),
    eta: isoDay((r.pod_eta ?? r.eta ?? null) as string | null),
    onHold: !!r.on_hold, cancelled: r.workflow_status === 'Cancelled', closed: !!r.lc_closed || !!r.closed_at,
  }))
  const today = todayIso()
  // only the bookings that would show (due by today, or no ETA) need their ticks read
  const first = jobOrdersToSend(all, new Set(), today)
  const due = new Set(first.rows.map((r) => r.id))
  const ask = all.filter((x) => due.has(x.id) || (!x.eta && jobOrderChecked(x))).map((x) => x.id)
  const sent = new Set<string>()
  const steps = await supabase.from('lifecycle_steps').select('id').eq('code', JOB_ORDER_STEP_CODE)
  if (steps.error) return null
  const stepIds = ((steps.data as { id: string }[] | null) ?? []).map((x) => x.id)
  for (let i = 0; stepIds.length && i < ask.length; i += 150) {
    // a ticked or skipped step counts, as on the Odex and freight cards
    const tk = await supabase.from('ff_lifecycle_ticks').select('ff_shipment_id').in('step_id', stepIds).in('ff_shipment_id', ask.slice(i, i + 150)).is('unticked_at', null)
    if (tk.error) return null
    for (const t of (tk.data as { ff_shipment_id: string }[] | null) ?? []) sent.add(t.ff_shipment_id)
  }
  return jobOrdersToSend(all, sent, today)
}

/** undefined while loading, null when the read failed or it is switched off (the card then hides). */
export function useJobOrders(enabled = true): JobOrdersDue | null | undefined {
  const [data, setData] = useState<JobOrdersDue | null | undefined>(undefined)
  useEffect(() => {
    if (!enabled) { setData(null); return }
    let live = true
    void loadJobOrdersDue().then((d) => { if (live) setData(d) }, () => { if (live) setData(null) })
    return () => { live = false }
  }, [enabled])
  return enabled ? data : null
}

const lifecycleLink = (id: string) => `/freight/${id}?tab=lifecycle`

/** Home: a card like the Odex filing card, the five most overdue, the rest in the MNR header card. */
export function JobOrdersCard({ data, className = '' }: { data: JobOrdersDue | null | undefined; className?: string }) {
  if (data === null) return null
  const rows = data?.rows
  const shown = rows?.slice(0, 5)
  const more = rows && shown ? rows.length - shown.length : 0
  const overdue = rows?.filter((r) => r.late > 0).length ?? 0
  return (
    <Card className={className}
      title={<span className="inline-flex items-center gap-2">Job orders to be sent{rows && rows.length > 0 && <span className={`rkc-pill rkc-pill-${overdue ? 'danger' : 'warn'}`}>{rows.length}</span>}</span>}
      right={<span className="text-xs text-text-muted">Due {JOB_ORDER_LEAD_DAYS} days before ETA at POD</span>}>
      <div className="rkc-pad" data-testid="job-orders">
        {!shown ? (
          <div aria-busy="true"><span className="shimmer block h-10 rounded-chip" /><span className="shimmer mt-2 block h-10 rounded-chip" /></div>
        ) : !shown.length ? (
          <p className="rkc-muted">Every CFS import due so far has its job order sent.</p>
        ) : (
          <ul className="rkc-week-list !mt-0">
            {shown.map((r) => (
              <li key={r.id}>
                <Link to={lifecycleLink(r.id)} className="rkc-week-row" style={{ gridTemplateColumns: '76px minmax(0, 1fr) auto' }} title="Open the booking's Lifecycle to tick Job order sent to CFS">
                  <span className="rkc-week-when">ETA<br />{fmtDay(r.eta, true)}</span>
                  <span className="min-w-0">
                    <span className="rkc-week-title sm:truncate">{r.ref}{r.customer ? ` · ${r.customer}` : ''}</span>
                    <span className="rkc-action-sub sm:truncate">
                      {[[r.vessel, r.voyage].filter(Boolean).join(' ') || 'Vessel not set', r.pod || 'POD not set'].join(' · ')}
                    </span>
                  </span>
                  <span className="flex flex-col items-end gap-1"><span className={`rkc-pill rkc-pill-${r.late > 0 ? 'danger' : 'warn'}`}>{jobOrderLateWords(r.late)}</span><span className="whitespace-nowrap text-[12px] text-text-muted">{arrivalWords(r.eta)}</span></span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <p className="rkc-note" data-testid="job-orders-icd">CFS bookings only. A booking going on to an ICD needs no job order.</p>
        {(more > 0 || (data && data.noEta > 0)) && (
          <p className="rkc-note">
            <NoEtaNote ships={data?.noEtaShips} one="CFS import" />{' '}
            {more > 0 && <Link to="/mnr-tracking" className="rkc-link !ml-0">All {rows!.length} on MNR</Link>}
          </p>
        )}
      </div>
    </Card>
  )
}

/** MNR header: a narrow glass column beside the container route, every booking due in a short scrolling list. */
export function JobOrdersHero({ data }: { data: JobOrdersDue | null | undefined }) {
  if (data === null) return null
  const rows = data?.rows
  const overdue = rows?.filter((r) => r.late > 0).length ?? 0
  return (
    <div className="bkj-odex" data-testid="mnr-job-orders">
      <p className="bkj-label">Job orders to be sent</p>
      <div className="bkj-odex-head">
        <span className="bkj-big">{rows ? rows.length : '–'}</span>
        <span className={`bkj-sub${overdue ? ' bkj-sub-warn' : ''}`}>
          {!rows ? '' : !rows.length ? 'Nothing due' : overdue ? `${overdue} overdue` : 'Due today'}
          <br />Due {JOB_ORDER_LEAD_DAYS} days before ETA · none for ICD bookings
        </span>
      </div>
      {rows && rows.length > 0 && (
        <ul className="bkj-odex-list">
          {rows.map((r) => (
            <li key={r.id}>
              <Link to={lifecycleLink(r.id)} className="bkj-odex-row" title={`${r.customer || r.ref} · ETA ${fmtDay(r.eta, true)} · ${arrivalWords(r.eta)}. Opens Lifecycle to tick Job order sent to CFS`}>
                <span className="bkj-odex-ref">{r.ref}<span className="bkj-odex-eta">{arrivalWords(r.eta)}</span></span>
                <span className={`bkj-odex-late${r.late > 0 ? ' bkj-sub-warn' : ''}`}>{jobOrderLateWords(r.late)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {data && data.noEta > 0 && <p className="bkj-sub bkj-odex-note">{plural(data.noEta, 'import')} with no ETA not checked</p>}
    </div>
  )
}
