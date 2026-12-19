import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Search } from 'lucide-react'
import { OpsPage, Card, Stat } from '../components/ops/ui'
import { useIsAdmin } from '../components/finance/shared'
import { useCurrentUser } from '../store/useAuthStore'
import { NewQuoteRequest } from '../components/quotes/NewQuoteRequest'
import { QuotePanel, statusChip } from '../components/quotes/QuotePanel'
import { BuyRatesTab } from '../components/quotes/BuyRatesTab'
import {
  SOURCE_LABEL, boxesLabel, durationLabel, laneLabel, loadQuoteRequest, loadQuoteRequests, loadQuoteTerms, minutesBetween, replyTimes, saveQuoteTerms,
  totalsByCurrency, type QuoteRequest, type QuoteStatus,
} from '../lib/quoteRequests'

/**
 * Quote requests (19 Dec 2026, features list section 2; SQL 1800). "No instant quotes": customers ask (portal, mail, phone),
 * sales type the sell and send it, the customer accepts in the portal or by mail, and Convert to booking fills the booking.
 * Every request is also an enquiry, so Won and Lost follow it with no second entry. Each row shows how long it has waited.
 * Tabs: Requests (everyone who can see bookings); Buy rates, Reply times and Terms (Admins only).
 */
type View = 'open' | 'quoted' | 'won' | 'closed' | 'all'
type Tab = 'requests' | 'buy' | 'speed' | 'terms'
const VIEWS: { id: View; label: string; has: QuoteStatus[] }[] = [
  { id: 'open', label: 'Waiting for a quote', has: ['New'] },
  { id: 'quoted', label: 'Sent', has: ['Quoted', 'Accepted'] },
  { id: 'won', label: 'Booked', has: ['Booked'] },
  { id: 'closed', label: 'Declined or closed', has: ['Declined', 'Withdrawn', 'Expired'] },
  { id: 'all', label: 'All', has: ['New', 'Quoted', 'Accepted', 'Declined', 'Expired', 'Booked', 'Withdrawn'] },
]
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' })
const money = (n: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(n)

export function QuoteRequestsPage() {
  const admin = useIsAdmin()
  const me = useCurrentUser()
  const [params, setParams] = useSearchParams()
  const [rows, setRows] = useState<QuoteRequest[] | null>(null)
  const [err, setErr] = useState('')
  const [tab, setTab] = useState<Tab>('requests')
  const [view, setView] = useState<View>('open')
  const [q, setQ] = useState('')
  const [adding, setAdding] = useState(false)
  const [open, setOpen] = useState<QuoteRequest | null>(null)
  const [terms, setTerms] = useState({ terms: '', days: 14 })
  const [, tick] = useState(0)

  const load = useCallback(async () => {
    setErr('')
    try {
      const [list, t] = await Promise.all([loadQuoteRequests(), loadQuoteTerms()])
      setRows(list); setTerms(t)
      setOpen((o) => (o ? list.find((r) => r.id === o.id) ?? null : o))
    } catch (e) { setErr(e instanceof Error ? e.message : 'The quote requests could not be read.') }
  }, [])
  useEffect(() => { void load() }, [load])
  // the waiting times move on by themselves
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 60000); return () => clearInterval(t) }, [])
  // ?open=<id> opens one request
  useEffect(() => {
    const id = params.get('open')
    if (!id || !rows) return
    setOpen(rows.find((r) => r.id === id) ?? null)
    setParams((p) => { const n = new URLSearchParams(p); n.delete('open'); return n }, { replace: true })
  }, [params, rows, setParams])

  const scoped = useMemo(() => (rows ?? []).filter((r) => {
    const t = q.trim().toLowerCase()
    return !t || [r.request_no, r.customer_name, r.contact_name, r.pol, r.pod, r.fpod, r.commodity, r.booking_ref].some((v) => (v ?? '').toLowerCase().includes(t))
  }), [rows, q])
  const count = (v: View) => scoped.filter((r) => VIEWS.find((x) => x.id === v)!.has.includes(r.status)).length
  const shown = scoped.filter((r) => VIEWS.find((x) => x.id === view)!.has.includes(r.status))
  const waiting = (rows ?? []).filter((r) => r.status === 'New')
  const oldest = waiting.length ? Math.max(...waiting.map((r) => minutesBetween(r.received_at))) : null
  const speed = replyTimes(rows ?? [])
  const all = speed.reduce((a, s) => ({ n: a.n + s.quoted, m: a.m + s.avgMin * s.quoted }), { n: 0, m: 0 })

  const tabs: { id: Tab; label: string }[] = [{ id: 'requests', label: 'Requests' }, ...(admin ? [{ id: 'buy' as Tab, label: 'Buy rates' }, { id: 'speed' as Tab, label: 'Reply times' }, { id: 'terms' as Tab, label: 'Terms' }] : [])]

  return (
    <OpsPage title="Quote requests" sub="Customers ask, you quote. Nothing is priced by itself: type the sell, set the validity and send it. Every request is also an enquiry."
      actions={<button type="button" className="ops-btn ops-btn-primary" onClick={() => setAdding(true)} data-testid="new-quote-request">New request</button>}>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Waiting for a quote" value={rows ? waiting.length : undefined} tone={waiting.length ? 'warn' : undefined} note={oldest !== null ? `oldest ${durationLabel(oldest)}` : undefined} />
        <Stat label="Sent, no answer yet" value={rows ? rows.filter((r) => r.status === 'Quoted').length : undefined} />
        <Stat label="Accepted, not booked" value={rows ? rows.filter((r) => r.status === 'Accepted').length : undefined} tone={rows?.some((r) => r.status === 'Accepted') ? 'accent' : undefined} />
        <Stat label="Average reply time" value={rows ? (all.n ? durationLabel(Math.round(all.m / all.n)) : '—') : undefined} note={all.n ? `${all.n} quoted` : undefined} />
      </div>

      {tabs.length > 1 && <div className="ops-tabs" role="tablist">{tabs.map((t) => <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className="ops-tab" onClick={() => setTab(t.id)}>{t.label}</button>)}</div>}

      {tab === 'requests' && <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 pt-2">
          <div className="ops-tabs mr-auto border-b-0" role="tablist">
            {VIEWS.map((v) => <button key={v.id} type="button" role="tab" aria-selected={view === v.id} className="ops-tab" onClick={() => setView(v.id)}>{v.label}<span className="n">{count(v.id)}</span></button>)}
          </div>
          <label className="relative mb-2 mt-2"><Search size={13} className="ops-muted pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input className="ops-input w-60 pl-7" placeholder="Customer, port, number" aria-label="Search quote requests" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        </div>
        {err && <p className="ops-danger px-4 py-3 text-[12px]" role="alert">{err}</p>}
        {!rows && !err && <p className="ops-muted px-4 py-10 text-center text-[12px]">Reading the quote requests…</p>}
        {rows && shown.length === 0 && <p className="ops-muted px-4 py-10 text-center text-[12px]">{rows.length === 0 ? 'No quote requests yet. They come in from the customer portal, or add one with New request.' : 'Nothing here.'}</p>}
        {rows && shown.length > 0 && (
          <div className="overflow-x-auto"><table className="ops-table" data-testid="quote-requests-table">
            <thead><tr><th>No.</th><th>Received</th><th>Customer</th><th>Lane</th><th>Boxes</th><th className="text-right">Quote</th><th>Waiting</th><th>Status</th></tr></thead>
            <tbody>{shown.map((r) => {
              const wait = minutesBetween(r.received_at, r.quoted_at)
              const tot = totalsByCurrency(r.quote_lines, r.containers)
              return (
                <tr key={r.id} className="ops-click" tabIndex={0} onClick={() => setOpen(r)} onKeyDown={(k) => { if (k.key === 'Enter') setOpen(r) }}>
                  <td className="mono font-medium">{r.request_no}</td>
                  <td className="whitespace-nowrap">{when(r.received_at)}<div className="ops-cap">{SOURCE_LABEL[r.source]}</div></td>
                  <td><div className="font-medium">{r.customer_name}</div><div className="ops-cap">{r.service === 'NVOCC' ? 'NVOCC' : 'Freight forwarding'} · {r.direction}</div></td>
                  <td className="whitespace-nowrap">{laneLabel(r)}</td>
                  <td className="whitespace-nowrap">{boxesLabel(r.containers)}</td>
                  <td className="whitespace-nowrap text-right tabular-nums">{tot.length ? tot.map((t) => `${t.currency} ${money(t.amount)}`).join(' + ') : <span className="ops-muted">—</span>}</td>
                  <td className={`whitespace-nowrap ${!r.quoted_at && wait > 240 ? 'ops-danger font-semibold' : ''}`}>{r.quoted_at ? <span className="ops-muted">quoted in {durationLabel(wait)}</span> : durationLabel(wait)}</td>
                  <td>{statusChip(r.status)}{r.valid_until && r.status === 'Quoted' && <div className="ops-cap mt-0.5">valid to {new Date(`${r.valid_until}T00:00:00`).toLocaleDateString('en-GB')}</div>}</td>
                </tr>)
            })}</tbody>
          </table></div>
        )}
      </Card>}

      {tab === 'buy' && admin && <BuyRatesTab />}

      {tab === 'speed' && admin && <Card title="Reply time per salesperson" right={<span className="ops-cap">From the request coming in to the first quote sent</span>}>
        {speed.length === 0 ? <p className="ops-muted px-4 py-8 text-center text-[12px]">No quote sent yet.</p> : (
          <table className="ops-table"><thead><tr><th>Salesperson</th><th className="text-right">Quoted</th><th className="text-right">Average</th><th className="text-right">Slowest</th></tr></thead>
            <tbody>{speed.map((s) => <tr key={s.name}><td>{s.name}</td><td className="text-right">{s.quoted}</td><td className="text-right">{durationLabel(s.avgMin)}</td><td className="text-right">{durationLabel(s.maxMin)}</td></tr>)}</tbody></table>
        )}
      </Card>}

      {tab === 'terms' && admin && <TermsTab terms={terms.terms} days={terms.days} by={me?.name ?? null} onSaved={() => void load()} />}

      <NewQuoteRequest open={adding} onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); void load().then(() => loadQuoteRequest(id)).then((r) => setOpen(r)) }} />
      <QuotePanel request={open} defaultDays={terms.days} terms={terms.terms} onClose={() => setOpen(null)} onChanged={() => void load()} />
    </OpsPage>
  )
}

function TermsTab({ terms, days, by, onSaved }: { terms: string; days: number; by: string | null; onSaved: () => void }) {
  const [t, setT] = useState(terms)
  const [d, setD] = useState(String(days))
  const [msg, setMsg] = useState('')
  useEffect(() => { setT(terms); setD(String(days)) }, [terms, days])
  const save = async () => {
    const n = Math.min(90, Math.max(1, Number(d) || 14))
    const e = await saveQuoteTerms(t, n, by)
    setMsg(e ?? 'Saved. Quotes sent from now on carry these terms; quotes already sent keep theirs.')
    if (!e) onSaved()
  }
  return (
    <Card title="Quote terms" right={<span className="ops-cap">Admin only</span>}>
      <div className="ops space-y-3 p-4">
        <label className="ops-cap block">Terms and conditions, one a line (printed on every quote PDF and shown in the portal)
          <textarea className="ops-input mt-1 w-full" rows={10} value={t} onChange={(e) => setT(e.target.value)} placeholder={'Rates are subject to space and equipment at the time of booking.\nLocal charges at destination are as per the line or agent tariff.'} /></label>
        <label className="ops-cap block w-48">Valid for, by default (days)<input className="ops-input mt-1 w-full text-right" inputMode="numeric" value={d} onChange={(e) => setD(e.target.value.replace(/\D/g, ''))} /></label>
        <div className="flex items-center gap-3"><button type="button" className="ops-btn ops-btn-primary" onClick={() => void save()}>Save terms</button>{msg && <span className="ops-cap" role="status">{msg}</span>}</div>
      </div>
    </Card>
  )
}
