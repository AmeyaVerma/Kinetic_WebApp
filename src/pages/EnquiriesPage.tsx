import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router-dom'
import { Search } from 'lucide-react'
import { supabase } from '../lib/supabaseClient'
import { OpsPage, Card, Stat, Chip } from '../components/ops/ui'
import { useIsAdmin } from '../components/finance/shared'
import { EnquiryModal } from '../components/enquiries/EnquiryModal'
import { useCompanyKind } from '../lib/company'
import { useFeature } from '../lib/features'
import { useEnquiriesOpen } from '../lib/access'
import { loadNvoccLinks } from '../components/kinetic/klEnquiries'
import { callsDue, ratesOf, wonNoBooking, boxesLabel, boxesOf, laneOf, loadEnquiries, lossLabel, pct, type Enquiry, type EnquiryStatus } from '../lib/enquiries'
import { MTick, useChangeClass } from '../components/ui/motionKit'
import { motionOn } from '../lib/motionKit'
import { RowOpen } from '../components/ui/RowOpen'
import { useBackState } from '../lib/backState'
import { WorkPill } from '../components/ops/WorkPills'

// RKS animation 46: enquiries seen without a booking, so the list can tell which ones were just converted (kept across the trip to New booking)
const UNLINKED_KEY = 'rks-enq-unlinked'
function justConverted(list: Enquiry[]): Set<string> {
  let prev: string[] = []
  try { prev = JSON.parse(sessionStorage.getItem(UNLINKED_KEY) ?? '[]') as string[] } catch { prev = [] }
  try { sessionStorage.setItem(UNLINKED_KEY, JSON.stringify(list.filter((e) => !e.booking_id).map((e) => e.id))) } catch { /* storage full or off */ }
  if (!motionOn()) return new Set()
  const was = new Set(prev)
  return new Set(list.filter((e) => e.booking_id && was.has(e.id)).map((e) => e.id))
}

/** 46: the outcome chip pops when the status changes. */
function OutcomeChip({ status }: { status: EnquiryStatus }) {
  const pop = useChangeClass(status)
  return <span className={`inline-block ${pop}`}><Chip kind={status === 'Won' ? 'delivered' : status === 'Lost' ? 'hold' : 'customs'}>{status}</Chip></span>
}

/**
 * Enquiries (RKS change 6, 19 Dec). Admins, and staff who open the list of bookings (SQL 4087); the reports and the rate cards stay with Admins.
 * One list, newest first, with Open / Won / Lost tabs and a search. Add enquiry and every row open the same form.
 */

type Tab = 'all' | EnquiryStatus
const fmtDay = (d: string) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' }) : '')
const money = (n: number | null, c: string) => (n == null ? '' : `${c === 'INR' ? '₹' : c === 'EUR' ? '€' : '$'}${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(n)}`)

export function EnquiriesPage() {
  const open = useEnquiriesOpen()
  if (open === null) return null
  if (!open) return <Navigate to="/home" replace />
  return <EnquiriesList />
}

function EnquiriesList() {
  const admin = useIsAdmin()
  const [params, setParams] = useSearchParams()
  const [rows, setRows] = useState<Enquiry[] | null>(null)
  const [refs, setRefs] = useState<Map<string, string>>(new Map())
  const [err, setErr] = useState('')
  const [tab, setTab] = useBackState<Tab>('enquiries.tab', 'all')
  const [q, setQ] = useBackState('enquiries.q', '')
  const [dir, setDir] = useBackState<'' | 'Import' | 'Export'>('enquiries.dir', '')
  const [open, setOpen] = useState<Enquiry | 'new' | null>(null)
  // Change 6 at Kinetic (19 Dec): Won enquiries that became NVOCC bookings (SQL 1740; empty until it is applied)
  const klCo = useCompanyKind() === 'kinetic'
  // F181, F192 at Kinetic: next call, Calls for today, a rate per type and one button (switch enquiry_calls). Off, the page is as it was
  const kinetic = !useFeature('enquiry_calls') && klCo
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
  const [nvLinks, setNvLinks] = useState<Map<string, { id: string; ref: string }>>(new Map())
  const [fresh, setFresh] = useState<Set<string>>(new Set())
  useEffect(() => {
    if (!fresh.size) return
    const t = window.setTimeout(() => setFresh(new Set()), 2500)
    return () => window.clearTimeout(t)
  }, [fresh])

  const load = useCallback(async () => {
    setErr('')
    try {
      const list = await loadEnquiries()
      if (klCo) setNvLinks(await loadNvoccLinks(list.filter((e) => e.status === 'Won').map((e) => e.id)))
      setRows(list)
      setFresh(justConverted(list))
      const ids = [...new Set(list.map((e) => e.booking_id).filter(Boolean))] as string[]
      if (ids.length) {
        const { data } = await supabase.from('ff_shipments').select('id, ref').in('id', ids)
        setRefs(new Map(((data ?? []) as { id: string; ref: string }[]).map((r) => [r.id, r.ref])))
      }
    } catch (e) { setErr(e instanceof Error ? e.message : 'The enquiries could not be read.') }
  }, [klCo])
  useEffect(() => { void load() }, [load])
  // ?new=1 (Home's Add enquiry) opens the Add enquiry form straight away
  useEffect(() => {
    if (params.get('new') !== '1') return
    setOpen('new')
    setParams((p) => { const n = new URLSearchParams(p); n.delete('new'); return n }, { replace: true })
  }, [params, setParams])
  // ?open=<id> (from a party page or a report) opens that enquiry
  useEffect(() => {
    const id = params.get('open')
    if (!id || !rows) return
    const e = rows.find((r) => r.id === id)
    if (e) setOpen(e)
    setParams((p) => { const n = new URLSearchParams(p); n.delete('open'); return n }, { replace: true })
  }, [params, rows, setParams])

  const scoped = useMemo(() => (rows ?? []).filter((e) => !dir || e.direction === dir).filter((e) => {
    const t = q.trim().toLowerCase()
    if (!t) return true
    return [e.enquiry_no, e.customer_name, e.shipper_name, e.pol, e.pod, e.fpod, e.agent_name, e.comments, refs.get(e.booking_id ?? ''), nvLinks.get(e.id)?.ref].some((v) => (v ?? '').toLowerCase().includes(t))
  }), [rows, dir, q, refs, nvLinks])
  const count = (s: EnquiryStatus) => scoped.filter((e) => e.status === s).length
  const shown = tab === 'all' ? scoped : scoped.filter((e) => e.status === tab)
  const decided = count('Won') + count('Lost')

  // won, and neither a freight nor an NVOCC booking made from it
  const unmade = (e: Enquiry) => wonNoBooking(e) && !nvLinks.has(e.id)
  // audit F192: whom to call today, and what was won but has no booking yet
  const calls = useMemo(() => (kinetic ? [] : callsDue(rows ?? [], today)), [rows, kinetic, today])
  const loose = kinetic ? 0 : (rows ?? []).filter(unmade).length

  const tabs: { id: Tab; label: string; n: number }[] = [
    { id: 'all', label: 'All', n: scoped.length }, { id: 'Open', label: 'Open', n: count('Open') },
    { id: 'Won', label: 'Won', n: count('Won') }, { id: 'Lost', label: 'Lost', n: count('Lost') },
  ]

  return (
    <OpsPage title="Enquiries" sub={kinetic ? 'Log each enquiry before it is a booking, then mark it Won or Lost, with the reason.' : 'Log each enquiry, call back on the day you set, then mark it Won or Lost, with the reason.'}
      actions={<>{admin && !klCo && <Link to="/freight/rate-cards" className="ops-btn min-h-10">Rate cards</Link>}{admin && <Link to="/customers?view=lost" className="ops-btn min-h-10">Lost enquiries</Link>}{admin && !kinetic && <Link to="/reports?view=enquiries" className="ops-btn min-h-10">Reports{decided ? ` · win rate ${pct(count('Won'), decided)}` : ''}</Link>}<button type="button" className="ops-btn ops-btn-primary" onClick={() => setOpen('new')} data-testid="add-enquiry">Add enquiry</button></>}>
      {!kinetic && (calls.length > 0 || loose > 0) && <Card title={<span className="inline-flex items-center gap-2">Calls for today<span className="rkc-pill rkc-count">{calls.length}</span></span>}>
        <ul className="divide-y divide-border border-t border-border" data-testid="enquiry-calls">
          {calls.map((e) => <li key={e.id}><button type="button" onClick={() => setOpen(e)} className="flex min-h-12 w-full flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-2.5 text-left hover:bg-accent-tint">
            <span className="min-w-0"><span className="block text-[14px] font-semibold text-text">{e.customer_name}</span><span className="block text-[13px] text-text-muted">{[laneOf(e), boxesLabel(e), e.comments].filter(Boolean).join(' · ')}</span></span>
            <span className="flex shrink-0 gap-2"><WorkPill tone={e.next_call_on! < today ? 'danger' : 'warn'}>{e.next_call_on! < today ? `Since ${fmtDay(e.next_call_on!)}` : 'Today'}</WorkPill>{e.valid_till && e.valid_till < today && <WorkPill tone="danger">Rate ended</WorkPill>}</span>
          </button></li>)}
          {loose > 0 && <li><button type="button" onClick={() => setTab('Won')} className="flex min-h-12 w-full items-center justify-between gap-4 px-5 py-2.5 text-left hover:bg-accent-tint"><span className="text-[14px] font-semibold text-text">Won, booking not made yet</span><WorkPill tone="danger">{loose}</WorkPill></button></li>}
        </ul>
      </Card>}
      {/* audit F181: at RKS the tabs below carry these counts, so they are not shown twice */}
      {kinetic && <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {/* card review (20 Dec): each card shows its enquiries below; Win rate opens the enquiry reports */}
        <Stat label="Open" value={rows ? count('Open') : undefined} note="Not yet won or lost" onClick={() => setTab('Open')} />
        <Stat label="Won" value={rows ? count('Won') : undefined} note="Turned into a booking" onClick={() => setTab('Won')} />
        <Stat label="Lost" value={rows ? count('Lost') : undefined} note="With the reason recorded" onClick={() => setTab('Lost')} />
        <Stat label="Win rate" value={rows ? pct(count('Won'), decided) : undefined} note={rows ? `of ${decided} decided ${admin ? ' · opens the reports' : ''}` : undefined} to={admin ? '/reports?view=enquiries' : undefined} />
      </div>}

      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 pt-2">
          <div className="ops-tabs mr-auto border-b-0 max-md:w-full max-md:flex-nowrap max-md:overflow-x-auto" role="tablist">
            {tabs.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className="ops-tab" onClick={() => setTab(t.id)}>{t.label}<span className="n">{t.n}</span></button>
            ))}
          </div>
          <select className="ops-input" aria-label="Import or export" value={dir} onChange={(e) => setDir(e.target.value as typeof dir)}>
            <option value="">Import and export</option><option value="Import">Import</option><option value="Export">Export</option>
          </select>
          <label className="relative mb-2 mt-2">
            <Search size={13} className="ops-muted pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input className="ops-input w-60 pl-7" placeholder="Customer, port, agent, number" aria-label="Search enquiries" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
        </div>
        {err && <p className="ops-danger px-4 py-3 text-[12px]" role="alert">{err}</p>}
        {!rows && !err && <p className="ops-muted px-4 py-10 text-center text-[12px]">Reading the enquiries…</p>}
        {rows && shown.length === 0 && (
          <p className="ops-muted px-4 py-10 text-center text-[12px]">{rows.length === 0 ? 'No enquiries yet. Add the first one with Add enquiry.' : 'No enquiry matches.'}</p>
        )}
        {/* a phone shows the rate and the outcome without a sideways pull */}
        {!kinetic && rows && shown.length > 0 && <ul className="divide-y divide-border md:hidden" data-testid="enquiry-cards">{shown.map((e) => (
          <li key={e.id}><button type="button" onClick={() => setOpen(e)} className="flex w-full items-start justify-between gap-3 px-4 py-3 text-left">
            <span className="min-w-0"><span className="block text-[14px] font-semibold text-text">{e.customer_name}</span><span className="block text-[13px] text-text-muted">{laneOf(e)} · {boxesLabel(e)}</span>
              <span className="block text-[13px] text-text">{ratesOf(e).map((r) => `${r.type} ${money(r.rate, e.quoted_currency)}`).join(', ') || 'No rate quoted yet'}</span>
              <span className="block text-[12.5px] text-text-muted">{e.enquiry_no} · {fmtDay(e.enquiry_date)}{e.booking_id ? ` · ${refs.get(e.booking_id) ?? 'booking made'}` : nvLinks.get(e.id) ? ` · ${nvLinks.get(e.id)!.ref}` : ''}</span></span>
            <span className="shrink-0 text-right"><OutcomeChip status={e.status} />{unmade(e) && <span className="ops-cap ops-danger mt-1 block">booking not made</span>}{e.status === 'Open' && e.next_call_on && <span className={`ops-cap mt-1 block ${e.next_call_on <= today ? 'ops-danger' : ''}`}>call {fmtDay(e.next_call_on)}</span>}</span>
          </button></li>))}</ul>}
        {rows && shown.length > 0 && (
          <div className={`overflow-x-auto ${kinetic ? '' : 'max-md:hidden'}`}>
            <table className="ops-table" data-testid="enquiries-table">
              <thead><tr><th>No.</th><th>Date</th><th>Customer</th><th>Lane</th><th>Boxes</th><th>Agent</th><th className="text-right">Quoted</th><th>Outcome</th></tr></thead>
              <tbody>
                {shown.map((e) => {
                  const { teu } = boxesOf(e)
                  return (
                    <tr key={e.id} className={`ops-click ${fresh.has(e.id) ? 'm-flash' : ''}`} onClick={() => setOpen(e)}>
                      <td className="mono font-medium"><RowOpen label={`Open enquiry ${e.enquiry_no}, ${e.customer_name}`}>{e.enquiry_no}</RowOpen></td>
                      <td className="whitespace-nowrap">{fmtDay(e.enquiry_date)}</td>
                      <td><div className="font-medium">{e.customer_name}</div>{e.shipper_name && <div className="ops-cap">Shipper: {e.shipper_name}</div>}</td>
                      <td><div className="whitespace-nowrap">{laneOf(e)}</div><div className="ops-cap">{[e.direction, e.fpod && e.fpod !== e.pod ? `FPOD ${e.fpod}` : ''].filter(Boolean).join(' · ')}</div></td>
                      <td><div className="whitespace-nowrap">{boxesLabel(e)}</div>{teu > 0 && <div className="ops-cap">{teu} TEU</div>}</td>
                      <td>{e.agent_name ?? <span className="ops-muted">—</span>}</td>
                      <td className="whitespace-nowrap text-right tabular-nums">{(!kinetic && ratesOf(e).length > 1 ? ratesOf(e).map((r) => <div key={r.type}><span className="ops-cap">{r.type}</span> {money(r.rate, e.quoted_currency)}</div>) : money(e.quoted_rate, e.quoted_currency)) || <span className="ops-muted">—</span>}{!kinetic && e.valid_till && e.status === 'Open' && <div className={`ops-cap ${e.valid_till < today ? 'ops-danger' : ''}`}>till {fmtDay(e.valid_till)}</div>}</td>
                      <td>
                        <OutcomeChip status={e.status} />
                        {e.status === 'Lost' && <div className="ops-cap mt-0.5">{lossLabel(e.loss_reason)}{e.loss_reason === 'rate' && e.wanted_rate != null ? `, lost to ${money(e.wanted_rate, e.quoted_currency)}` : ''}</div>}
                        {e.status === 'Won' && e.booking_id && <div className="ops-cap mt-0.5"><Link className={`ops-link ${fresh.has(e.id) ? 'm-popin inline-flex items-center gap-1' : ''}`} to={`/freight/${e.booking_id}`} onClick={(ev) => ev.stopPropagation()}>{fresh.has(e.id) && <MTick size={12} />}{refs.get(e.booking_id) ?? 'Booking'}</Link></div>}
                        {!kinetic && unmade(e) && <div className="ops-cap ops-danger mt-0.5">booking not made</div>}
                        {!kinetic && e.status === 'Open' && e.next_call_on && <div className={`ops-cap mt-0.5 ${e.next_call_on <= today ? 'ops-danger' : ''}`}>call {fmtDay(e.next_call_on)}</div>}
                        {e.status === 'Won' && !e.booking_id && nvLinks.get(e.id) && <div className="ops-cap mt-0.5"><Link className="ops-link" to={`/nvocc/${nvLinks.get(e.id)!.ref || nvLinks.get(e.id)!.id}`} onClick={(ev) => ev.stopPropagation()}>{nvLinks.get(e.id)!.ref}</Link></div>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <EnquiryModal open={open !== null} enquiry={open === 'new' ? null : open} bookingRef={open && open !== 'new' && open.booking_id ? refs.get(open.booking_id) : null}
        nvoccBooking={open && open !== 'new' ? nvLinks.get(open.id) ?? null : null}
        onClose={() => setOpen(null)} onSaved={() => { setOpen(null); void load() }} />
    </OpsPage>
  )
}
