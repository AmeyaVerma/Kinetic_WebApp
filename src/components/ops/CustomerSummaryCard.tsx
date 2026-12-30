import { useShowAll } from '../../lib/exportAll'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useBackState } from '../../lib/backState'
import { Card, Skel } from './ui'
import { loadBookings, type OpsBooking } from './data'
import { fmtDay, inr, isoDay, nameKey, plural, usd } from './format'
import { isOwed, type OwedRow } from '../../lib/outstandingByCustomer'
import { chosenCustomer, customerKeyOf } from '../../lib/customerKey'
import { customersOwe } from '../../lib/customersOwe'
import { useFeature } from '../../lib/features'
import { useCompanyKind } from '../../lib/company'

/**
 * Customer summary for Capt. Khurana (Siddharth, 22 Dec: "build a customer summary which allow the user to select customer and then shows the
 * customers TEUs, lanes and bookings; the bookings drop down shows booking number, shipper name, POL, POD, ETA and invoices pending").
 * Reading only. What counts is the same as TEUs per customer (lib/simpleBookings.ts): every booking, import and export, open and closed, not
 * cancelled. Invoices pending are the unpaid ones of Outstanding payments (rks_invoice_report), matched to the booking by its number.
 * Simple view only (RksAdminHome renders it for no one else).
 *
 * Kinetic (switch customer_summary_nvocc, SQL 3653): NVOCC bookings and their containers stand beside the freight ones, and what a customer owes is the
 * one figure Finance shows (rks_customers_owe), with invoices that have no booking counted under the customer they are made out to.
 */
/** What this list needs of a booking, freight or NVOCC. */
type Row = Pick<OpsBooking, 'id' | 'ref' | 'customer' | 'customerKey' | 'shipper' | 'pol' | 'pod' | 'etd' | 'eta' | 'teu' | 'containers' | 'unsized' | 'closed'> & { nv?: boolean }
type Owed = Pick<OwedRow, 'booking_ref' | 'currency' | 'balance'> & { party?: string }
interface NvRow { id: string; ref: string; customer: string; shipper: string; pol: string; pod: string; etd: string | null; eta: string | null; containers: number; teu: number; unsized: number; closed: boolean }
/** NVOCC bookings; none when the database does not have them yet. */
async function loadNv(): Promise<Row[]> {
  const { data, error } = await supabase.rpc('kl_customer_summary_rows')
  return error ? [] : ((data as NvRow[] | null) ?? []).map((r) => ({ ...r, teu: Number(r.teu), customerKey: nameKey(r.customer), nv: true }))
}
type Pending = { n: number; by: Map<string, number> }
const money = (cur: string, n: number) => (cur === 'INR' ? inr(n) : cur === 'USD' ? usd(n) : `${cur} ${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`)
const MAX_ROWS = 100

export function CustomerSummaryCard({ className = '' }: { className?: string }) {
  const [rows, setRows] = useState<Row[] | null | undefined>(undefined)
  const [owed, setOwed] = useState<Owed[] | null | undefined>(undefined)
  const [key, setKey] = useBackState('md-customer-summary.key', '')
  const [open, setOpen] = useBackState('md-customer-summary.open', false)
  const [all, setAll] = useShowAll()
  const kin = useCompanyKind() === 'kinetic', nv = useFeature('customer_summary_nvocc') && kin

  useEffect(() => {
    let on = true
    void Promise.all([loadBookings(), nv ? loadNv() : []]).then(([b, n]) => { if (on) setRows([...b.filter((x) => !x.cancelled), ...n].map((x) => ({ ...x, customerKey: customerKeyOf(x.customerKey) }))) }, () => { if (on) setRows(null) })
    if (nv) {
      void customersOwe(true).then((o) => { if (on) setOwed(o ? (o.rows ?? []).filter((r) => r.part !== 'group').map((r) => ({ booking_ref: r.ref, currency: r.currency, balance: r.balance, party: r.party })) : null) }, () => { if (on) setOwed(null) })
      return () => { on = false }
    }
    // a failed read of the invoices shows the bookings with "–" under Invoices pending, never a false "none"
    void Promise.resolve(supabase.rpc('rks_invoice_report', { p_include_test: false })).then(({ data, error }) => { if (on) setOwed(error ? null : ((data as OwedRow[] | null) ?? []).filter(isOwed)) }, () => { if (on) setOwed(null) })
    return () => { on = false }
  }, [nv])

  // customers, the one with most TEU first
  const customers = useMemo(() => {
    const by = new Map<string, { key: string; name: string; teu: number; n: number; open: number }>()
    for (const b of rows ?? []) {
      const g = by.get(b.customerKey) ?? { key: b.customerKey, name: b.customer || 'No customer', teu: 0, n: 0, open: 0 }
      g.teu += b.teu; g.n++; if (!b.closed) g.open++; by.set(b.customerKey, g)
    }
    return [...by.values()].sort((a, b) => b.teu - a.teu || a.name.localeCompare(b.name))
  }, [rows])

  const pendingByRef = useMemo(() => {
    const m = new Map<string, Pending>()
    for (const r of owed ?? []) {
      const bal = Number(r.balance) || 0
      if (bal <= 0 || !r.booking_ref) continue
      const p = m.get(r.booking_ref) ?? { n: 0, by: new Map<string, number>() }
      p.n++; p.by.set(r.currency, (p.by.get(r.currency) ?? 0) + bal); m.set(r.booking_ref, p)
    }
    return m
  }, [owed])

  // Kinetic: invoices without a booking stand under the customer they are made out to
  const loose = useMemo(() => {
    const m = new Map<string, Pending>(), refs = new Set((rows ?? []).map((b) => b.ref))
    for (const r of nv ? owed ?? [] : []) {
      if (r.booking_ref && refs.has(r.booking_ref)) continue
      const k = customerKeyOf(nameKey(r.party)), p = m.get(k) ?? { n: 0, by: new Map<string, number>() }
      p.n++; p.by.set(r.currency, (p.by.get(r.currency) ?? 0) + (Number(r.balance) || 0)); m.set(k, p)
    }
    return m
  }, [nv, owed, rows])
  const owedByCustomer = useMemo(() => {
    const m = new Map<string, Map<string, number>>()
    for (const b of rows ?? []) { const p = pendingByRef.get(b.ref); if (!p) continue; const t = m.get(b.customerKey) ?? new Map<string, number>(); for (const [c, v] of p.by) t.set(c, (t.get(c) ?? 0) + v); m.set(b.customerKey, t) }
    for (const [k, p] of loose) { const t = m.get(k) ?? new Map<string, number>(); for (const [c, v] of p.by) t.set(c, (t.get(c) ?? 0) + v); m.set(k, t) }
    return new Map([...m].map(([k, t]) => [k, [...t]] as const))
  }, [rows, pendingByRef, loose])
  const sel = chosenCustomer(customers, key)
  const mine = useMemo(() => (rows ?? []).filter((b) => b.customerKey === key).sort((a, b) => (isoDay(b.eta ?? b.etd) ?? '').localeCompare(isoDay(a.eta ?? a.etd) ?? '')), [rows, key])
  const teu = mine.reduce((n, b) => n + b.teu, 0)
  const boxes = mine.reduce((n, b) => n + b.containers, 0)
  const unsized = mine.reduce((n, b) => n + b.unsized, 0)
  const lanes = useMemo(() => {
    const m = new Map<string, { pol: string; pod: string; teu: number; n: number }>()
    for (const b of mine) {
      const k = `${b.pol}\u0000${b.pod}`
      const g = m.get(k) ?? { pol: b.pol || 'POL', pod: b.pod || 'POD', teu: 0, n: 0 }
      g.teu += b.teu; g.n++; m.set(k, g)
    }
    return [...m.values()].sort((a, b) => b.teu - a.teu || b.n - a.n)
  }, [mine])
  const owedTotals = useMemo(() => {
    const t = new Map<string, number>(); let n = 0
    for (const b of mine) { const p = pendingByRef.get(b.ref); if (!p) continue; n += p.n; for (const [c, v] of p.by) t.set(c, (t.get(c) ?? 0) + v) }
    const more = loose.get(key); if (more) { n += more.n; for (const [c, v] of more.by) t.set(c, (t.get(c) ?? 0) + v) }
    return { n, by: [...t] }
  }, [mine, pendingByRef, loose, key])
  const kinds = nv && mine.some((b) => b.nv) ? `${plural(mine.filter((b) => !b.nv).length, 'freight booking')}, ${plural(mine.filter((b) => b.nv).length, 'NVOCC booking')} · ` : '', apart = loose.get(key)

  const shown = all ? mine : mine.slice(0, MAX_ROWS)
  return (
    <Card title="Customer summary" className={className} right={
      rows ? <select aria-label="Choose a customer" data-testid="cs-select" className="max-w-[60vw] rounded-chip border border-border bg-surface px-2.5 py-1.5 text-[13px] text-text" value={sel ? key : ''} onChange={(e) => { setKey(e.target.value); setAll(false) }}>
        <option value="">All customers</option>
        {customers.map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}
      </select> : undefined}>
      <div className="rkc-pad" data-testid="customer-summary">
        {rows === undefined ? <Skel className="h-24" />
          : rows === null ? <p className="rkc-muted m-empty">The bookings could not be read just now. Reload to try again.</p>
          : !sel ? <ul className="-mx-2 divide-y divide-border" data-testid="cs-all">{customers.map((c) => {
            // audit F182 (Siddharth, 25 Dec): the page opens on every customer, the biggest first; a press opens one
            const due = owedByCustomer.get(c.key)
            return <li key={c.key}><button type="button" onClick={() => { setKey(c.key); setAll(false) }} className="flex min-h-12 w-full items-center justify-between gap-4 rounded-btn px-2 py-2.5 text-left hover:bg-accent-tint">
              <span className="min-w-0"><span className="block break-words text-[14px] font-semibold text-text">{c.name}</span><span className="block text-[12.5px] text-text-muted">{plural(c.n, 'booking')}{c.open ? `, ${c.open} open` : ''}{due ? <> · <span className="text-danger">{due.map(([cur, v]) => money(cur, v)).join(' and ')} unpaid</span></> : ''}</span></span>
              <span className="shrink-0 text-right text-[14px] font-semibold tabular-nums text-text">{c.teu} <span className="text-[12.5px] font-normal text-text-muted">TEU</span></span>
            </button></li>
          })}</ul>
          : <>
            <div className="grid grid-cols-3 gap-3">
              <div><p className="text-[12.5px] text-text-muted">TEU</p><p className="text-[26px] font-bold leading-tight tabular-nums text-text" data-testid="cs-teu">{teu}</p></div>
              <div><p className="text-[12.5px] text-text-muted">Bookings</p><p className="text-[26px] font-bold leading-tight tabular-nums text-text">{mine.length}</p></div>
              <div><p className="text-[12.5px] text-text-muted">Invoices pending</p><p className="text-[26px] font-bold leading-tight tabular-nums text-text">{owed === undefined ? '–' : owed === null ? '–' : owedTotals.n}</p></div>
            </div>
            <p className="pt-1 text-[12.5px] text-text-muted">
              {kinds}{plural(boxes, 'container')}{owedTotals.by.length ? ` · owes ${owedTotals.by.map(([c, v]) => money(c, v)).join(' and ')}` : ''}
              {unsized ? ` · ${plural(unsized, 'container')} with no size are not in the TEU` : ''}
            </p>
            {!!apart && <p className="pt-1 text-[12.5px] text-text-muted">{plural(apart.n, 'invoice')} of these {apart.n === 1 ? 'has' : 'have'} no booking: {[...apart.by].map(([c, v]) => money(c, v)).join(' and ')}.</p>}
            <h3 className="pt-4 text-[13px] font-semibold text-text">Lanes</h3>
            <ul className="divide-y divide-border" data-testid="cs-lanes">
              {lanes.map((l) => <li key={`${l.pol}-${l.pod}`} className="flex items-baseline justify-between gap-3 py-2 text-[13px]">
                <span className="min-w-0 truncate text-text">{l.pol} <span className="text-text-muted">to</span> {l.pod}</span>
                <span className="shrink-0 tabular-nums text-text-muted">{plural(l.n, 'booking')} · {l.teu} TEU</span>
              </li>)}
            </ul>
            <button type="button" className="mt-3 flex w-full items-center justify-between rounded-chip border border-border px-3 py-2 text-[13px] font-medium text-text" aria-expanded={open} data-testid="cs-bookings-toggle" onClick={() => setOpen(!open)}>
              <span>Bookings ({mine.length})</span><ChevronDown size={16} className={open ? 'rotate-180' : ''} aria-hidden="true" />
            </button>
            {open && <>
              <ul className="divide-y divide-border" data-testid="cs-bookings">
                {shown.map((b) => {
                  const p = pendingByRef.get(b.ref)
                  return <li key={b.id}><Link to={b.nv ? `/nvocc/${encodeURIComponent(b.ref)}` : `/freight/${b.id}`} className="block py-2.5 text-[13px]">
                    <span className="flex items-baseline justify-between gap-3"><b className="text-text">{b.ref}{b.nv && <span className="font-normal text-text-muted"> · NVOCC</span>}</b><span className="shrink-0 text-text-muted">ETA {b.eta ? fmtDay(isoDay(b.eta) ?? '') : 'not set'}</span></span>
                    <span className="block truncate text-text-muted">{b.shipper || 'Shipper not set'} · {b.pol || 'POL'} to {b.pod || 'POD'}</span>
                    <span className={`block ${p ? 'text-danger' : 'text-text-muted'}`}>{owed === undefined || owed === null ? 'Invoices pending: –' : p ? `${plural(p.n, 'invoice')} pending · ${[...p.by].map(([c, v]) => money(c, v)).join(' and ')}` : 'No invoice pending'}</span>
                  </Link></li>
                })}
              </ul>
              {!all && mine.length > MAX_ROWS && <button type="button" className="ops-link pt-2" onClick={() => setAll(true)}>Show all {mine.length}</button>}
            </>}
          </>}
      </div>
    </Card>
  )
}
