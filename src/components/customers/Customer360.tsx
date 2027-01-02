import { useCompanyKind } from '../../lib/company'
import { isBilled, isCredit, leftOn, partyAccount } from '../../lib/partyAccount'
import { usePartyDocs, usePartyProformas, type PartyDoc, type PartyProformas } from './usePartyOwes'
import { useBackState } from '../../lib/backState'
import { useEffect, useState, type ReactNode } from 'react'
import { MetricCard } from '../ui/MetricCard'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate, fmtDateTime, istDay } from '../../lib/dates'
import { useCurrentUser } from '../../store/useAuthStore'
import { Loading } from '../ui/Loading'
import { Badge } from '../ui/Badge'
import { useAccess } from '../../lib/access'
import { financialYear } from '../../lib/agents'
import { Bars, VIZ } from '../reports/ops/Charts'
import { profitColor, profitTone } from '../../lib/profitTone'
import { useKlMdView } from '../../lib/klMd'
import { CustomerArrivalSheet } from './CustomerArrivalSheet'

interface Bk { id: string; ref: string; booking_type: string | null; lc_stage: string | null; closed: boolean; pol: string | null; pod: string | null; etd: string | null; created_at?: string | null }
interface Inv { id: string; no: string; date: string | null; due: string | null; currency: string; amount: number; zoho: string | null }
interface View { bookings: Bk[]; invoices: { outstanding_inr: number; outstanding_usd: number; other_currency_inr: number; count: number; rows: Inv[] } | null; last_mail: { at: string; subject: string | null; status: string; recipient: string | null } | null }
interface Profit { month: string; sell_inr: number; cost_inr: number; profit_inr: number; bookings: number }

const inr = (n: number) => Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })
const usd = (n: number) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })

/**
 * A10 (10 Dec spec): Customer 360. One overview of a customer: bookings open and closed, what is outstanding (INR and USD, with the Zoho status),
 * the last mail queued or sent from the ERP, and the profit trend, which only an Admin receives: the database returns it to nobody else.
 * Contacts and documents already have their own tabs, so this page links to them.
 */
export function Customer360({ partyId, name = '', asList = false, setAsList, onTab, rksFinal = false }: { partyId: string; name?: string; asList?: boolean; setAsList?: (v: boolean) => void; onTab: (t: string) => void; rksFinal?: boolean }) {
  const isAdmin = String(useCurrentUser()?.role) === 'admin'
  const access = useAccess()
  // Redesign 23: staff get the overdue count and the average clearance instead of money (rks_customer_staff_stats, counts and days only)
  const [sstat, setSstat] = useState<{ overdue_count: number; avg_clearance_days: number | null; open_bookings: number; bookings_fy: number } | null>(null)
  useEffect(() => { void Promise.resolve(supabase.rpc('rks_customer_staff_stats', { p_party: partyId })).then(({ data }) => { const r = (data as { overdue_count: number; avg_clearance_days: number | null; open_bookings: number; bookings_fy: number }[] | null)?.[0]; if (r) setSstat(r) }) }, [partyId])
  const [v, setV] = useState<View | null | undefined>(undefined)
  const [profit, setProfit] = useState<Profit[]>([])
  const [showClosed, setShowClosed] = useBackState('customer360.showClosed', true)
  // Siddharth, 31 Dec: in the MD view the bookings of a customer are the arrival sheet; the plain list, closed ones too, is one press away
  const sheetHere = useKlMdView() && access.can('dsr.sheets.view')
  useEffect(() => {
    let live = true
    void (async () => {
      const { data } = await supabase.rpc('rks_customer_360', { p_party: partyId })
      if (!live) return
      setV((data as View | null) ?? null)
      if (isAdmin) { const p = await supabase.rpc('rks_customer_profit', { p_party: partyId }); if (live) setProfit((p.data as Profit[]) ?? []) }
    })()
    return () => { live = false }
  }, [partyId, isAdmin])
  const kl = useCompanyKind() === 'kinetic', docs = usePartyDocs(partyId), pf = usePartyProformas(partyId)
  if (v === undefined) return <Loading />
  if (v === null) return <p className="text-sm text-muted">The overview is not available for this customer.</p>
  // #122: newest booking first by its number (the refs run in order), so the list never looks shuffled
  const all = v.bookings.slice().sort((a, b) => b.ref.localeCompare(a.ref))
  const open = all.filter((b) => !b.closed), closed = all.filter((b) => b.closed)
  const list = showClosed ? all : open
  const fyl = financialYear()
  // #122: "This year" counts bookings made this financial year (booking date), open or closed; a booking with no ETD yet still counts
  const madeOn = (b: Bk) => istDay(b.created_at ?? b.etd ?? '') // 181: the India day
  const thisYear = all.filter((b) => { const d = madeOn(b); return !!d && d >= fyl.start && d <= fyl.end })
  // #122: the trend shows the same financial year as the tile, oldest month first, so its rows add up to the tile
  const profitRows = profit.filter((p) => String(p.month).slice(0, 10) >= fyl.start && String(p.month).slice(0, 10) <= fyl.end).sort((a, b) => String(a.month).localeCompare(String(b.month)))
  const profitFy = profitRows.reduce((a, p) => a + Number(p.profit_inr), 0)
  const maxP = Math.max(1, ...profitRows.map((p) => Math.abs(p.profit_inr)))
  const laneCount = new Map<string, number>()
  for (const b of all) if (b.pol || b.pod) { const k = `${b.pol ?? '—'} → ${b.pod ?? '—'}`; laneCount.set(k, (laneCount.get(k) ?? 0) + 1) }
  const lanes = [...laneCount].sort((a, b) => b[1] - a[1]).slice(0, 5)
  // Part E: the most recent booking date (India day) for the "Last booking date" tile
  const lastMade = all.map(madeOn).filter(Boolean).sort().pop() ?? ''
  const chartRows = profitRows.map((p) => ({ month: new Date(p.month).toLocaleDateString('en-IN', { month: 'short', year: '2-digit' }), profit: Math.round(Number(p.profit_inr)), bookings: Number(p.bookings) }))
  // kr/066: the same balance as the statement and the ledger (TDS and credit notes counted); before it is read, or on an older database, the old figure
  const sums = docs ? partyAccount(docs, kl) : null
  const unpaid = sums ? sums.reduce((a, x) => a + x.unpaid, 0) : v.invoices?.count ?? 0
  const owes = (cur: 'INR' | 'USD', sign: string) => {
    const x = sums ? sums.find((c) => c.currency === cur)?.left ?? 0 : cur === 'INR' ? v.invoices?.outstanding_inr ?? 0 : v.invoices?.outstanding_usd ?? 0
    return `${sign}${(cur === 'INR' ? inr : usd)(Math.abs(x))}${x < -0.005 ? ' in credit' : ''}`
  }
  if (rksFinal) return (
    <div className="space-y-5" data-testid="customer-360">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Last booking date" value={lastMade ? fmtDate(lastMade) : 'None yet'} sub={`${open.length} open · ${closed.length} closed · ${all.length} in all`} go="c360-bookings" />
        <Tile label="This year" value={String(thisYear.length)} sub={`Booked in FY ${fyl.label}, open or closed`} go="c360-bookings" />
        {v.invoices ? (
          <Tile label="Outstanding" value={`${owes('INR', '₹ ')} · ${owes('USD', '$ ')}`} sub={pf?.n ? `${unpaid} unpaid · proformas ₹ ${inr(pf.inr)} (${pf.n})` : `${unpaid} unpaid tax invoice${unpaid === 1 ? '' : 's'}, INR and USD`} go="c360-outstanding" />
        ) : (
          <>
            <Tile label="Overdue invoices" value={sstat ? String(sstat.overdue_count) : '…'} sub="Count only, no amounts" go="c360-outstanding" />
            <Tile label="Average clearance" value={sstat?.avg_clearance_days == null ? '—' : `${sstat.avg_clearance_days} days`} sub="Invoice date to payment" go="c360-outstanding" />
          </>
        )}
        {isAdmin && <Tile label="Profit this year" value={`₹ ${inr(profitFy)}`} sub="Closed bookings · Admin only" tone={profitTone(profitFy)} go="c360-profit" />}
      </div>
      <Lanes lanes={lanes} />
      <div id="c360-bookings" className="scroll-mt-20"><BookingsList list={list} showClosed={showClosed} setShowClosed={setShowClosed}
        sheet={sheetHere ? { on: !asList, set: (on) => setAsList?.(!on), body: () => <CustomerArrivalSheet partyId={partyId} name={name} /> } : undefined} /></div>
      <div id="c360-outstanding" className="scroll-mt-20"><Outstanding v={v} loaded={access.loaded} docs={docs} kl={kl} pf={pf} /></div>
      {isAdmin && (
        <section data-testid="profit-trend" id="c360-profit" className="scroll-mt-20">
          <h4 className="mb-1 text-sm font-semibold text-text">Bookings and profit per month, FY {fyl.label} <span className="ml-1 text-[11px] font-normal text-muted">Admin only · closed bookings, by the month they were closed · total <span className={profitTone(profitFy)}>₹ {inr(profitFy)}</span></span></h4>
          {chartRows.length === 0 ? <p className="text-sm text-muted">No booking of this customer was closed this year.</p> : (
            <div className="grid gap-3 lg:grid-cols-2">
              <div className="rounded-card border border-border p-3"><p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">Bookings closed</p><Bars data={chartRows} x="month" series={[{ key: 'bookings', label: 'Bookings closed', color: VIZ[0] }]} height={180} /></div>
              <div className="rounded-card border border-border p-3"><p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">Profit (₹)</p><Bars data={chartRows} x="month" series={[{ key: 'profit', label: 'Profit ₹', color: VIZ[1] }]} height={180} /></div>
            </div>
          )}
        </section>
      )}
    </div>
  )
  return (
    <div className="space-y-5" data-testid="customer-360">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Open" value={String(open.length)} sub={`${closed.length} closed · ${all.length} in all`} />
        <Tile label="This year" value={String(thisYear.length)} sub={`Booked in FY ${fyl.label}, open or closed`} />
        {v.invoices ? (
          <>
            <Tile label="Outstanding (INR)" value={owes('INR', '₹ ')} sub={`${unpaid} unpaid tax invoice${unpaid === 1 ? '' : 's'}${pf?.n ? ` · proformas to pay ₹ ${inr(pf.inr)} (${pf.n})` : ''}`} />
            <Tile label="Outstanding (USD)" value={owes('USD', '$ ')} sub="From the ERP's issued invoices" />
          </>
        ) : (
          <>
            <Tile label="Overdue invoices" value={sstat ? String(sstat.overdue_count) : '…'} sub="Count only, no amounts" />
            <Tile label="Average clearance" value={sstat?.avg_clearance_days == null ? '—' : `${sstat.avg_clearance_days} days`} sub="Invoice date to payment" />
          </>
        )}
        {isAdmin && <Tile label="Profit this year" value={`₹ ${inr(profitFy)}`} sub="Closed bookings · Admin only" tone={profitTone(profitFy)} />}
        <Tile label="Last mail from the ERP" value={v.last_mail ? fmtDate(v.last_mail.at) : 'None yet'} sub={v.last_mail ? `${v.last_mail.subject ?? '(no subject)'} · ${v.last_mail.status}` : 'No mail queued for this customer'} />
      </div>

      <section>
        <h4 className="mb-2 text-sm font-semibold text-text">Top lanes</h4>
        {lanes.length === 0 ? <p className="text-sm text-muted">No lanes yet.</p> : (
          <ul className="space-y-1 text-xs">{lanes.map(([l, n]) => <li key={l} className="flex justify-between border-b border-border py-1 last:border-0"><span className="text-text">{l}</span><span className="font-mono text-muted">{n} booking{n === 1 ? '' : 's'}</span></li>)}</ul>
        )}
      </section>

      <section>
        <div className="mb-2 flex items-center justify-between"><h4 className="text-sm font-semibold text-text">Bookings</h4>
          <label className="flex items-center gap-1.5 text-xs text-muted"><input type="checkbox" className="accent-primary" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> Include closed</label></div>
        {list.length === 0 ? <p className="text-sm text-muted">No bookings yet.</p> : (
          <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm">
            <thead><tr className="border-b border-border text-[11px] uppercase text-muted"><th className="py-1.5">Booking</th><th>Type</th><th>Stage</th><th>Route</th><th>ETD</th></tr></thead>
            <tbody>{list.map((b) => (
              <tr key={b.id} className="border-b border-border last:border-0">
                <td className="py-1.5 font-mono text-xs"><Link className="text-link hover:underline" to={`/freight/${b.ref}`}>{b.ref}</Link></td>
                <td className="text-xs">{b.booking_type ?? '—'}</td>
                <td className="text-xs">{b.closed ? <Badge tone="neutral" label="Closed" /> : (b.lc_stage ?? '—')}</td>
                <td className="text-xs">{b.pol ?? '—'} → {b.pod ?? '—'}</td>
                <td className="text-xs">{b.etd ? fmtDate(b.etd) : '—'}</td>
              </tr>))}</tbody></table></div>
        )}
      </section>

      <Outstanding v={v} loaded={access.loaded} docs={docs} kl={kl} pf={pf} />

      <section className="flex flex-wrap gap-2 text-xs">
        <button className="rounded-btn border border-border px-3 py-1.5 hover:bg-surface-head" onClick={() => onTab('contacts')}>Contacts held</button>
        <button className="rounded-btn border border-border px-3 py-1.5 hover:bg-surface-head" onClick={() => onTab('compliance')}>Documents held</button>
        {v.last_mail && <span className="self-center text-muted">Last mail {fmtDateTime(v.last_mail.at)} to {v.last_mail.recipient ?? '—'}</span>}
      </section>

      {isAdmin && (
        <section data-testid="profit-trend">
          <h4 className="mb-1 text-sm font-semibold text-text">Profit trend, FY {fyl.label} <span className="ml-1 text-[11px] font-normal text-muted">Admin only · closed bookings, by the month they were closed · total <span className={profitTone(profitFy)}>₹ {inr(profitFy)}</span></span></h4>
          {profitRows.length === 0 ? <p className="text-sm text-muted">No booking of this customer was closed this year.</p> : (
            <div className="space-y-1">{profitRows.map((p) => (
              <div key={p.month} className="flex items-center gap-3 text-xs"><span className="w-20 text-muted">{new Date(p.month).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })}</span>
                <span className="h-3 rounded opacity-80" style={{ width: `${Math.max(2, Math.abs(p.profit_inr) / maxP * 60)}%`, background: profitColor(p.profit_inr) }} />
                <span className={`font-mono ${profitTone(p.profit_inr)}`}>₹ {inr(p.profit_inr)}</span><span className="text-muted">{p.bookings} booking{p.bookings === 1 ? '' : 's'}</span></div>))}</div>
          )}
        </section>
      )}
    </div>
  )
}

/** Card review (20 Dec): the one card style; `go` scrolls to the part of this page the card counts. */
function Tile({ label, value, sub, tone, go }: { label: string; value: string; sub: string; tone?: string; go?: string }) {
  const open = go ? () => document.getElementById(go)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) : undefined
  return <MetricCard size="sm" label={label} value={<span className={tone || undefined}>{value}</span>} sub={<span className="block truncate" title={sub}>{sub}</span>} onOpen={open} />
}

type Lane = [string, number]
function Lanes({ lanes }: { lanes: Lane[] }) {
  return (
    <section>
      <h4 className="mb-2 text-sm font-semibold text-text">Top lanes</h4>
      {lanes.length === 0 ? <p className="text-sm text-muted">No lanes yet.</p> : (
        <ul className="space-y-1 text-xs">{lanes.map(([l, n]) => <li key={l} className="flex justify-between border-b border-border py-1 last:border-0"><span className="text-text">{l}</span><span className="font-mono text-muted">{n} booking{n === 1 ? '' : 's'}</span></li>)}</ul>
      )}
    </section>
  )
}

/** `sheet`: the MD view's arrival sheet in place of the list, with a switch between the two. */
function BookingsList({ list, showClosed, setShowClosed, sheet }: { list: Bk[]; showClosed: boolean; setShowClosed: (v: boolean) => void; sheet?: { on: boolean; set: (on: boolean) => void; body: () => ReactNode } }) {
  const onSheet = !!sheet?.on
  return (
    <section>
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2"><h4 className="text-sm font-semibold text-text">Bookings</h4>
        {sheet && (
          <div role="tablist" aria-label="Bookings view" className="ops inline-flex rounded-btn border border-line p-0.5">
            {([[true, 'Arrival sheet'], [false, 'List']] as const).map(([k, label]) => (
              <button key={label} type="button" role="tab" aria-selected={onSheet === k} onClick={() => sheet.set(k)} className={`ops-btn ops-btn-sm border-0 ${onSheet === k ? 'ops-btn-primary' : ''}`}>{label}</button>
            ))}
          </div>
        )}
        {!onSheet && <label className="ml-auto flex items-center gap-1.5 text-xs text-muted"><input type="checkbox" className="accent-primary" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> Include closed</label>}</div>
      {onSheet ? sheet.body() : list.length === 0 ? <p className="text-sm text-muted">No bookings yet.</p> : (
        <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm">
          <thead><tr className="border-b border-border text-[11px] uppercase text-muted"><th className="py-1.5">Booking</th><th>Type</th><th>Stage</th><th>Route</th><th>ETD</th></tr></thead>
          <tbody>{list.map((b) => (
            <tr key={b.id} className="border-b border-border last:border-0">
              <td className="py-1.5 font-mono text-xs"><Link className="text-link hover:underline" to={`/freight/${b.ref}`}>{b.ref}</Link></td>
              <td className="text-xs">{b.booking_type ?? '—'}</td>
              <td className="text-xs">{b.closed ? <Badge tone="neutral" label="Closed" /> : (b.lc_stage ?? '—')}</td>
              <td className="text-xs">{b.pol ?? '—'} → {b.pod ?? '—'}</td>
              <td className="text-xs">{b.etd ? fmtDate(b.etd) : '—'}</td>
            </tr>))}</tbody></table></div>
      )}
    </section>
  )
}

function Outstanding({ v, loaded, docs, kl, pf }: { v: View; loaded: boolean; docs: PartyDoc[] | null; kl: boolean; pf: PartyProformas | null }) {
  const zoho = new Map((v.invoices?.rows ?? []).map((r) => [r.id, r.zoho]))
  // what is still to come on each, not the full total; the older read stands in until the documents are here
  const rows = docs ? docs.filter((d) => isBilled(d) && !isCredit(d) && leftOn(d, kl) > 0.005).map((d) => ({ id: d.id, no: d.no, date: d.date, due: d.due, currency: d.currency, amount: leftOn(d, kl), zoho: zoho.get(d.id) })) : v.invoices?.rows ?? []
  const credit = docs ? partyAccount(docs, kl).filter((c) => c.credit > 0) : []
  const amt = (cur: string, n: number) => `${cur === 'USD' ? '$' : cur === 'INR' ? '₹' : cur + ' '}${cur === 'USD' ? usd(n) : inr(n)}`
  return (
    <section>
      <h4 className="mb-2 text-sm font-semibold text-text">Invoices outstanding</h4>
      {!v.invoices ? <p className="text-sm text-muted">Invoice amounts are shown to Admin, and to Accounts when ticked.{loaded ? ' You see the overdue count and average clearance above.' : ''}</p>
        : rows.length === 0 ? <p className="text-sm text-muted">{pf?.n ? 'Nothing outstanding on tax invoices.' : 'Nothing outstanding.'}</p> : (
        <table className="w-full text-left text-sm"><thead><tr className="border-b border-border text-[11px] uppercase text-muted"><th className="py-1.5">Invoice</th><th>Date</th><th>Due</th><th className="text-right">Still to pay</th><th className="pl-4">Zoho</th></tr></thead>
          <tbody>{rows.map((i) => (
            <tr key={i.id} className="border-b border-border last:border-0"><td className="py-1.5 font-mono text-xs">{i.no}</td><td className="text-xs">{i.date ? fmtDate(i.date) : '—'}</td><td className="text-xs">{i.due ? fmtDate(i.due) : '—'}</td>
              <td className="text-right font-mono text-xs">{amt(i.currency, i.amount)}</td><td className="pl-4 text-xs">{i.zoho ?? 'Not pushed'}</td></tr>))}</tbody></table>
      )}
      {v.invoices && credit.map((c) => <p key={c.currency} className="mt-2 text-[13px] text-text-2">Less credit notes {amt(c.currency, c.credit)}: {c.left < -0.005 ? 'in credit' : 'outstanding'} <b className="font-semibold">{amt(c.currency, Math.abs(c.left))}</b>.</p>)}
      {v.invoices && !!pf?.n && <p className="mt-2 text-[13px] text-text" data-testid="overview-proformas">Unpaid proformas <b className="font-semibold">{amt('INR', pf.inr)}</b> ({pf.n}), still to be paid. No tax invoice is made on them yet.</p>}
      {v.invoices && !!pf?.heldN && <p className="mt-1 text-[12px] text-text-muted">Not counted: {pf.heldN} proforma{pf.heldN === 1 ? '' : 's'} without approval, {amt('INR', pf.heldInr)}.</p>}
    </section>
  )
}
