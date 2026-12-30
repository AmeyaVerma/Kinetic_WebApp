import { setPageActions } from '../../../lib/pageActions'
import { partyAccount, type AccountDoc } from '../../../lib/partyAccount'
import { readAll } from '../../../lib/readAll'
import { SaveView } from '../../list/SaveView'
import { useBackState } from '../../../lib/backState'
import { InHero } from '../../ui/heroSlot'
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from '../../../lib/supabaseClient'
import { Loading } from '../../ui/Loading'
import { useAccess } from '../../../lib/access'
import { monthTitle } from '../../../lib/soa'
import { useCompanyKind } from '../../../lib/company'
import { useFeature } from '../../../lib/features'
import { freightKind, type FreightKind } from '../../../lib/agentRates'
import { amountIn, AdminTag, LockPage, useIsAdmin } from '../shared'
import { CustomerStatement } from './PartyStatement'
import { STEPS, agentStep, type Step } from './soaSteps'
import { CountUp } from '../../ui/motionKit'

const SoaReports = lazy(() => import('../../../pages/soa/SoaPage').then((m) => ({ default: m.SoaPage })))

/** Below zero is money in credit. */
const owedWord = (cur: string, n: number) => (n < 0 ? `${amountIn(cur, -n, 0)} in credit` : amountIn(cur, n, 0))
/** Final decisions: the month picker, newest first; last month is the default. */
const istNow = () => new Date(Date.now() + 5.5 * 3600000)
const monthsBack = (n: number) => { const d = istNow(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - n); return d.toISOString().slice(0, 7) }
const MONTH_CHOICES = Array.from({ length: 24 }, (_, i) => monthsBack(i))
const monthEnd = (ym: string) => { const d = new Date(`${ym}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return d.toISOString().slice(0, 10) }
/** A booking's month on the SOA is its BOOKING DATE in IST (Siddharth, 7 Dec), the same as the month page (agent_soa_month). */
const istMonth = (ts: string) => new Date(new Date(ts).getTime() + 5.5 * 3600000).toISOString().slice(0, 7)

/**
 * SOA, design B (Ameya, 20 Dec): a list on the left and the chosen party's statement on the right, all on one screen.
 * Agents: each agent's bookings in the chosen month (by agent_ref and booking date, like the month page), how many are prepaid and
 * collect, and where the month's statement is. The panel lists the agent's months with a step bar and the one next thing to do.
 * Admin only (or soa.page.view): the tables behind it are cut by RLS, and anyone else gets the lock page.
 */
interface M { id: string; agent_id: string; month: string; status: string; currency: string; net_payable: number | null; sent_at: string | null; sent_by: string | null; finalised_by: string | null; carried_to_soa_id: string | null }
interface L { month_id: string; status: string; overhead: boolean; accepted: boolean }
interface CM { party_id: string; month: string; status: Step; currency: string }
interface Open extends AccountDoc { id: string; party_id: string | null; party_name: string | null }
interface Ship { id: string; agent_ref: string; created_at: string; kind: FreightKind }
type Counts = { n: number; prepaid: number; collect: number; notSet: number }
const emptyCounts = (): Counts => ({ n: 0, prepaid: 0, collect: 0, notSet: 0 })
const addTo = (c: Counts, k: FreightKind) => { c.n++; if (k === 'Prepaid') c.prepaid++; else if (k === 'Collect') c.collect++; else c.notSet++ }

/** Where a month stands: 'Not started' (bookings, no statement yet) or one of the five steps. */
type Where = Step | 'Not started'
const PILL: Record<Where, string> = {
  'Not started': 'bg-chip-customs-bg text-chip-customs-fg', Draft: 'bg-chip-booked-bg text-chip-booked-fg', Matched: 'bg-chip-transit-bg text-chip-transit-fg',
  Approved: 'bg-accent-tint text-accent', Sent: 'bg-chip-customs-bg text-chip-customs-fg', Settled: 'bg-chip-delivered-bg text-chip-delivered-fg',
}
const pillLabel = (w: Where) => (w === 'Not started' ? 'To start' : w)

export function SoaHub() {
  const kind = useCompanyKind()
  const kinetic = kind === 'kinetic', rks = useFeature('freight_soa') // the RKS sheet; Kinetic freight too (SQL 3649)
  const admin = useIsAdmin()
  const access = useAccess()
  const allowed = admin || access.can('soa.page.view')
  const [params, setParams] = useSearchParams()
  const tab = (['agents', 'customers', 'reports'].includes(params.get('tab') ?? '') ? params.get('tab') : 'agents') as 'agents' | 'customers' | 'reports'
  const setParam = (k: string, v: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (v === null) n.delete(k); else n.set(k, v); return n }, { replace: true })
  const setTab = (t: 'agents' | 'customers' | 'reports') => setParams((p) => { const n = new URLSearchParams(p); if (t === 'agents') n.delete('tab'); else n.set('tab', t); n.delete('party'); return n }, { replace: true })
  const [ym, setYm] = useState(MONTH_CHOICES[1])
  const [stepPick, setStepPick] = useState<Where | null>(null)
  const [rebate, setRebate] = useState<Map<string, number>>(new Map())
  // RKS (25 Dec, SQL 3350): the month of a booking is its booking date, counted in the database so this page and the sheet always agree
  const [rksCounts, setRksCounts] = useState<{ agent_id: string; month: string; bookings: number; collect: number; prepaid: number; not_set: number }[] | null>(null)
  const [agents, setAgents] = useState<{ id: string; name: string }[]>([])
  const [months, setMonths] = useState<M[] | null>(null)
  const [lines, setLines] = useState<L[]>([])
  const [ships, setShips] = useState<Ship[]>([])
  const [cms, setCms] = useState<CM[]>([])
  const [open, setOpen] = useState<Open[]>([])
  // #110: every customer with a booking is listed, not only those with an unpaid invoice
  const [booked, setBooked] = useState<{ party_id: string; name: string; n: number }[]>([])
  const [q, setQ] = useBackState('soa-hub.q', '')
  const [reload, setReload] = useState(0)
  const refresh = useCallback(() => setReload((x) => x + 1), [])

  useEffect(() => {
    if (!allowed) return
    void (async () => {
      const [a, m, c, inv, sh] = await Promise.all([
        supabase.from('agents').select('id, name').eq('is_test', false).order('name').limit(2000),
        supabase.from('soa_months').select('id, agent_id, month, status, currency, net_payable, sent_at, sent_by, finalised_by, carried_to_soa_id').order('month', { ascending: false }).limit(3000),
        supabase.from('soa_customer_months').select('party_id, month, status, currency').order('month', { ascending: false }).limit(3000),
        readAll((f, t) => supabase.from('invoices').select('id, party_id, party_name, currency, total:grand_total, status, paid_at, paid:paid_amount, made_here:made_in_erp, kind:doc_kind, against_invoice_id').eq('type', 'AR').in('doc_kind', ['Tax Invoice', 'Debit Note', 'Credit Note']).not('status', 'in', '("Cancelled","Void","Draft")').eq('is_test', false).is('deleted_at', null).order('id').range(f, t)),
        supabase.from('ff_shipments').select('id, agent_ref, booking_party_id, customer_name, created_at, hbl_freight_terms, mbl_freight_terms, freight_terms, is_test, workflow_status').is('deleted_at', null).limit(20000),
      ])
      type ShipRow = { id: string; agent_ref: string | null; booking_party_id: string | null; customer_name: string | null; created_at: string; hbl_freight_terms: string | null; mbl_freight_terms: string | null; freight_terms: string | null; is_test: boolean | null; workflow_status: string | null }
      const rows = ((sh.error ? [] : sh.data) as ShipRow[] | null ?? []).filter((r) => !r.is_test && r.workflow_status !== 'Cancelled')
      setShips(rows.filter((r) => r.agent_ref).map((r) => ({ id: r.id, agent_ref: String(r.agent_ref), created_at: r.created_at, kind: freightKind(r) })))
      const bm = new Map<string, { party_id: string; name: string; n: number }>()
      for (const r of rows) {
        if (!r.booking_party_id) continue
        const b = bm.get(r.booking_party_id) ?? { party_id: r.booking_party_id, name: r.customer_name ?? '', n: 0 }
        b.n++; if (!b.name && r.customer_name) b.name = r.customer_name
        bm.set(r.booking_party_id, b)
      }
      const ids = [...bm.keys()]
      for (let i = 0; i < ids.length; i += 200) {
        const { data } = await supabase.from('parties').select('id, legal_name, display_name').in('id', ids.slice(i, i + 200))
        for (const p of (data as { id: string; legal_name: string | null; display_name: string | null }[] | null) ?? []) { const b = bm.get(p.id); if (b) b.name = p.legal_name || p.display_name || b.name }
      }
      setBooked([...bm.values()])
      setAgents((a.data as { id: string; name: string }[]) ?? [])
      const ms = (m.data as unknown as M[]) ?? []
      setCms(c.error ? [] : ((c.data as unknown as CM[]) ?? []))
      // kr/066: what is left after payments, TDS and credit notes, the same sum as the ledger, not the full totals
      const docs = (inv.data as unknown as Open[]) ?? [], got = new Map<string, number>()
      const rc = await readAll((f, t) => supabase.from('invoice_receipts').select('invoice_id, amount, tds_amount, round_off').is('voided_at', null).order('id').range(f, t))
      for (const r of (rc.data as { invoice_id: string; amount: number; tds_amount: number | null; round_off: number | null }[] | null) ?? []) got.set(r.invoice_id, (got.get(r.invoice_id) ?? 0) + Number(r.amount) + Number(r.tds_amount ?? 0) + Number(r.round_off ?? 0))
      setOpen(docs.map((d) => ({ ...d, settled: got.get(d.id) ?? null })))
      const mids = ms.map((x) => x.id)
      const ls: L[] = []
      for (let i = 0; i < mids.length; i += 100) {
        const { data } = await supabase.from('soa_lines').select('month_id, status, overhead, accepted').in('month_id', mids.slice(i, i + 100)).limit(50000)
        ls.push(...((data as L[]) ?? []))
      }
      setLines(ls)
      setMonths(ms)
    })()
  }, [allowed, reload])

  useEffect(() => {
    if (!allowed || !rks) return
    void supabase.rpc('rks_soa_counts').then(({ data }) => setRksCounts((data as typeof rksCounts) ?? null))
  }, [allowed, rks, reload])

  // the month's rebate due per agent (profit engine 0852, Admin only); nothing is shown when it refuses. RKS reads it from its own sheet (AgentPanel).
  useEffect(() => {
    if (!allowed || rks) return
    let live = true
    void (async () => {
      const m = new Map<string, number>()
      const fin = await supabase.rpc('fin_agent_profit', { p_company: kinetic ? 'kinetic' : 'rks', p_from: `${ym}-01`, p_to: monthEnd(ym) })
      if (!fin.error) for (const r of (fin.data as { agent_id: string | null; rebate: { usd?: number } | null }[] | null) ?? []) if (r.agent_id) m.set(String(r.agent_id), Number(r.rebate?.usd ?? 0))
      if (live) setRebate(m)
    })()
    return () => { live = false }
  }, [allowed, ym, kinetic, rks])

  const stepOf = useMemo(() => {
    const per = new Map<string, { n: number; un: number }>()
    for (const l of lines) { const p = per.get(l.month_id) ?? { n: 0, un: 0 }; p.n++; if (l.status === 'Not matched' && !l.overhead && !l.accepted) p.un++; per.set(l.month_id, p) }
    return (m: M) => ({ step: agentStep(m, per.get(m.id)?.un ?? 0, per.get(m.id)?.n ?? 0), lines: per.get(m.id)?.n ?? 0, unmatched: per.get(m.id)?.un ?? 0 })
  }, [lines])

  // bookings per agent per month, split prepaid / collect
  const bookingsBy = useMemo(() => {
    const by = new Map<string, Map<string, Counts>>()
    if (rksCounts) {
      for (const r of rksCounts) {
        const per = by.get(r.agent_id) ?? new Map<string, Counts>()
        per.set(r.month.slice(0, 7), { n: r.bookings, prepaid: r.prepaid, collect: r.collect, notSet: r.not_set }); by.set(r.agent_id, per)
      }
      return by
    }
    for (const s of ships) {
      const per = by.get(s.agent_ref) ?? new Map<string, Counts>()
      const k = istMonth(s.created_at)
      const c = per.get(k) ?? emptyCounts()
      addTo(c, s.kind); per.set(k, c); by.set(s.agent_ref, per)
    }
    return by
  }, [ships, rksCounts])

  const agentRows = useMemo(() => agents.map((a) => {
    const mine = (months ?? []).filter((m) => m.agent_id === a.id)
    const cur = mine.find((m) => m.month.slice(0, 7) === ym)
    const c = bookingsBy.get(a.id)?.get(ym) ?? emptyCounts()
    const where: Where | null = cur ? stepOf(cur).step : c.n ? 'Not started' : null
    const otherOpen = mine.filter((m) => m.month.slice(0, 7) !== ym && m.status !== 'Completed').map((m) => m.month.slice(0, 7))
    return { ...a, cur, where, c, otherOpen, hasHistory: mine.length > 0 || (bookingsBy.get(a.id)?.size ?? 0) > 0 }
  }).filter((r) => r.name.toLowerCase().includes(q.toLowerCase())), [agents, months, stepOf, q, ym, bookingsBy])
  const active = agentRows.filter((r) => r.c.n > 0 || r.cur).filter((r) => !stepPick || r.where === stepPick)
    .sort((x, y) => y.c.n - x.c.n || x.name.localeCompare(y.name))
  const quiet = agentRows.filter((r) => !r.c.n && !r.cur && (r.hasHistory || !!q))
  const counts = useMemo(() => {
    const c = new Map<Where, number>()
    for (const r of agentRows) if (r.where) c.set(r.where, (c.get(r.where) ?? 0) + 1)
    return c
  }, [agentRows])
  const monthTotals = useMemo(() => {
    const t = emptyCounts()
    for (const per of bookingsBy.values()) { const c = per.get(ym); if (c) { t.n += c.n; t.prepaid += c.prepaid; t.collect += c.collect; t.notSet += c.notSet } }
    return t
  }, [bookingsBy, ym])

  const custRows = useMemo(() => {
    const by = new Map<string, { id: string; name: string; inr: number; usd: number; n: number; bookings: number }>()
    for (const b of booked) by.set(b.party_id, { id: b.party_id, name: b.name || '—', inr: 0, usd: 0, n: 0, bookings: b.n })
    const mine = new Map<string, Open[]>()
    for (const o of open) if (o.party_id) mine.set(o.party_id, [...(mine.get(o.party_id) ?? []), o])
    for (const [party_id, docs] of mine) {
      const sums = partyAccount(docs, kinetic), o = { party_id, party_name: docs[0].party_name }, unpaid = sums.reduce((a, x) => a + x.unpaid, 0)
      if (!unpaid && !sums.some((x) => Math.abs(x.left) > 0.005)) continue
      const r = by.get(o.party_id) ?? { id: o.party_id, name: o.party_name ?? '—', inr: 0, usd: 0, n: 0, bookings: 0 }
      if (r.name === '—' && o.party_name) r.name = o.party_name
      for (const x of sums) if (x.currency === 'INR') r.inr = x.left; else if (x.currency === 'USD') r.usd = x.left
      r.n = unpaid
      by.set(o.party_id, r)
    }
    // owing customers first (largest first), then the rest by name
    return [...by.values()].filter((r) => r.name.toLowerCase().includes(q.toLowerCase()))
      .sort((a, b) => (b.inr + b.usd * 80) - (a.inr + a.usd * 80) || a.name.localeCompare(b.name)).map((r) => ({ ...r, latest: cms.find((c) => c.party_id === r.id && c.month.slice(0, 7) === ym) }))
  }, [open, booked, cms, q, ym, kinetic])

  if (!allowed) return <LockPage title="SOA" what="SOA" />
  if (!months) return <Loading />

  const partyParam = params.get('party')
  const pickedAgent = tab === 'agents' ? (agentRows.find((r) => r.id === partyParam) ?? active[0] ?? null) : null
  const pickedCust = tab === 'customers' ? (custRows.find((r) => r.id === partyParam) ?? custRows[0] ?? null) : null

  return (
    <div className="space-y-4" data-testid="soa-hub">
      <InHero>
      <div className="page-header flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2"><h1 className="text-fs-title font-semibold tracking-[-0.01em] text-text">Statements of account</h1><AdminTag /></div>
          <p className="mt-1 text-fs-body text-text-muted">{tab === 'customers' ? 'Pick a customer on the left. Their months open on the right.' : tab === 'reports' ? 'SOA reports.' : 'Pick an agent on the left. Their months and the next thing to do open on the right.'}</p>
        </div>
        <div ref={setPageActions} className="flex flex-wrap items-center gap-2">
          {kinetic && <Link to="/soa/nvocc" className="rounded-btn border border-border px-3 py-1.5 text-[12px] font-medium text-text hover:bg-accent-tint">NVOCC agent settlement</Link>}
          {tab !== 'reports' && (
            <>
              {tab !== 'customers' && <label className="flex items-center gap-1.5 text-[12px] text-text-muted">Month
                <select value={ym} onChange={(e) => { setYm(e.target.value); setStepPick(null) }} className="h-8 rounded-input border border-border bg-surface px-2 text-[13px] text-text">
                  {MONTH_CHOICES.map((m) => <option key={m} value={m}>{monthTitle(m)}</option>)}
                </select>
              </label>}
              <input value={q} onChange={(e) => setQ(e.target.value)} aria-label={tab === 'customers' ? 'Search a customer' : 'Search an agent'} placeholder={tab === 'customers' ? 'Search a customer' : 'Search an agent'} className="h-8 w-56 rounded-input border border-border bg-surface px-3 text-[13px] text-text" /><SaveView />
            </>
          )}
        </div>
      </div>
      </InHero>

      <div role="tablist" className="flex gap-6 border-b border-border">
        {(['agents', 'customers', 'reports'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
            className={`-mb-px border-b-2 py-2.5 text-[13px] ${tab === t ? 'border-accent font-semibold text-text' : 'border-transparent font-medium text-text-muted hover:text-text'}`}>
            {t === 'agents' ? 'Agents' : t === 'customers' ? 'Customers' : 'Reports'}
          </button>
        ))}
      </div>

      {tab === 'reports' ? (
        <Suspense fallback={<Loading />}><SoaReports embedded /></Suspense>
      ) : tab === 'agents' ? (
        <div className="flex flex-wrap items-start gap-4">
          <section aria-label="Agents" className="w-full overflow-hidden rounded-card border border-border bg-surface md:w-[340px] md:flex-none">
            <div className="border-b border-row-line px-4 py-3">
              <p className="text-[12px] text-text-muted">
                Booked in {monthTitle(ym)}: <b className="font-semibold text-text">{monthTotals.n}</b>
                {monthTotals.n > 0 && <> · {monthTotals.collect} collect · {monthTotals.prepaid} prepaid{monthTotals.notSet ? ` · ${monthTotals.notSet} terms not set` : ''}</>}
              </p>
              {counts.size > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {(['Not started', ...STEPS] as Where[]).filter((w) => counts.get(w)).map((w) => (
                    <button key={w} type="button" aria-pressed={stepPick === w} onClick={() => setStepPick(stepPick === w ? null : w)}
                      className={`rounded-full px-2.5 py-1 text-[11.5px] font-semibold ${PILL[w]} ${stepPick === w ? 'ring-1 ring-accent' : ''}`}>
                      {counts.get(w)} {pillLabel(w).toLowerCase()}
                    </button>
                  ))}
                  {stepPick && <button type="button" onClick={() => setStepPick(null)} className="px-1.5 text-[11.5px] text-link hover:underline">Show all</button>}
                </div>
              )}
            </div>
            {active.map((r) => {
              const on = pickedAgent?.id === r.id
              return (
                <button key={r.id} type="button" aria-current={on || undefined} onClick={() => setParam('party', r.id)}
                  className={`flex min-h-[56px] w-full items-center gap-3 border-b border-row-line px-4 py-2.5 text-left last:border-0 ${on ? 'bg-accent-tint' : 'hover:bg-surface-head'}`}>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-text">{r.name}</span>
                    <span className="block text-[12px] text-text-muted">
                      {r.c.n ? `${r.c.n} booking${r.c.n === 1 ? '' : 's'}` : 'No bookings'}
                      {r.c.n > 0 && <> · {[r.c.collect && `${r.c.collect} collect`, r.c.prepaid && `${r.c.prepaid} prepaid`, r.c.notSet && `${r.c.notSet} not set`].filter(Boolean).join(', ')}</>}
                    </span>
                  </span>
                  {r.where && <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold ${PILL[r.where]}`}>{pillLabel(r.where)}</span>}
                </button>
              )
            })}
            {active.length === 0 && <p className="px-4 py-6 text-center text-[13px] text-text-muted">{stepPick ? 'No agent at this step.' : `No agent bookings in ${monthTitle(ym)}.`}</p>}
            {quiet.length > 0 && !stepPick && (
              <div className="border-t border-row-line bg-surface-head px-4 py-3 text-[12px] text-text-muted">
                No bookings in {monthTitle(ym)}:{' '}
                {quiet.map((r, i) => <span key={r.id}>{i > 0 && ', '}<button type="button" onClick={() => setParam('party', r.id)} className={`hover:underline ${pickedAgent?.id === r.id ? 'font-semibold text-text' : 'text-text-2'}`}>{r.name}</button></span>)}
              </div>
            )}
          </section>
          <div className="min-w-0 flex-1 basis-[480px]">
            {pickedAgent
              ? <AgentPanel key={pickedAgent.id} agentId={pickedAgent.id} name={pickedAgent.name} ym={ym} months={months.filter((m) => m.agent_id === pickedAgent.id)} stepOf={stepOf}
                  bookings={bookingsBy.get(pickedAgent.id) ?? new Map()} rebateUsd={rebate.get(pickedAgent.id) ?? null} admin={admin} rks={rks} onChanged={refresh} />
              : <div className="rounded-card border border-border bg-surface px-6 py-10 text-center text-[13px] text-text-muted">Pick an agent to see their statements.</div>}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-start gap-4">
          <section aria-label="Customers" className="w-full overflow-hidden rounded-card border border-border bg-surface md:w-[340px] md:flex-none">
            <div className="border-b border-row-line px-4 py-3 text-[12px] text-text-muted">Customers with a booking, an unpaid invoice or a note · {custRows.length}</div>
            <div className="max-h-[70vh] overflow-y-auto">
              {custRows.map((r) => {
                const on = pickedCust?.id === r.id
                return (
                  <button key={r.id} type="button" aria-current={on || undefined} onClick={() => setParam('party', r.id)}
                    className={`flex min-h-[56px] w-full items-center gap-3 border-b border-row-line px-4 py-2.5 text-left last:border-0 ${on ? 'bg-accent-tint' : 'hover:bg-surface-head'}`}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-text">{r.name}</span>
                      <span className="block text-[12px] text-text-muted">{r.bookings ? `${r.bookings} booking${r.bookings === 1 ? '' : 's'}` : 'No bookings'}{r.n ? ` · ${r.n} unpaid invoice${r.n === 1 ? '' : 's'}` : ''}</span>
                    </span>
                    {(r.inr || r.usd)
                      ? <span className="shrink-0 text-right font-mono text-[12px] text-text">{r.inr ? owedWord('INR', r.inr) : ''}{r.inr && r.usd ? <br /> : null}{r.usd ? owedWord('USD', r.usd) : ''}</span>
                      : r.latest ? <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold ${PILL[r.latest.status]}`}>{r.latest.status}</span> : null}
                  </button>
                )
              })}
              {custRows.length === 0 && <p className="px-4 py-6 text-center text-[13px] text-text-muted">No customers found.</p>}
            </div>
          </section>
          <div className="min-w-0 flex-1 basis-[480px]">
            {pickedCust
              ? <div className="rounded-card border border-border bg-surface px-5 py-5"><CustomerStatement key={pickedCust.id} id={pickedCust.id} embedded /></div>
              : <div className="rounded-card border border-border bg-surface px-6 py-10 text-center text-[13px] text-text-muted">Pick a customer to see their statement.</div>}
          </div>
        </div>
      )}
    </div>
  )
}

/* ── The agent panel ───────────────────────────────────────────────────── */

/** The five steps as a bar, the reached ones filled, with the step names under it. */
function StepBar({ step, rks }: { step: Step; rks?: boolean }) {
  // RKS matches no uploaded statement, so its months have four steps
  const steps: readonly Step[] = rks ? STEPS.filter((x) => x !== 'Matched') : STEPS
  const at = steps.indexOf(step)
  return (
    <div className={`keep-grid grid gap-1 ${rks ? 'grid-cols-4' : 'grid-cols-5'}`} aria-label={`Step: ${step}`}>
      {/* RKS animation 52: the reached steps grow in from the left, one after another */}
      {steps.map((s, i) => <span key={s} className="h-1.5 overflow-hidden rounded-full bg-row-line">{i <= at && <span className="m-scale-x block h-full rounded-full bg-accent" style={{ animationDelay: `${i * 60}ms` }} />}</span>)}
      {steps.map((s, i) => <span key={s + 'l'} className={`text-[11px] ${i === at ? 'font-semibold text-accent' : 'text-text-muted'}`}>{s}</span>)}
    </div>
  )
}

interface MonthRow { ym: string; c: Counts; m: M | null; step: Step | null; lines: number; unmatched: number }
type Act = { label: string; to?: string; run?: () => void; hint: string }

function AgentPanel({ agentId, name, ym, months, stepOf, bookings, rebateUsd: rebateIn, admin, rks, onChanged }: {
  agentId: string; name: string; ym: string; months: M[]; stepOf: (m: M) => { step: Step; lines: number; unmatched: number }
  bookings: Map<string, Counts>; rebateUsd: number | null; admin: boolean; rks: boolean; onChanged: () => void
}) {
  // RKS: the rebate of the month comes from the same sheet the month page shows
  const [sheetRebate, setSheetRebate] = useState<number | null>(null)
  useEffect(() => {
    if (!rks || !admin) return
    let live = true
    void supabase.rpc('rks_soa_sheet', { p_agent: agentId, p_month: `${ym}-01` }).then(({ data }) => { if (live) setSheetRebate((data as { sheet: { totals: { rebate: number } } } | null)?.sheet.totals.rebate ?? null) })
    return () => { live = false }
  }, [rks, admin, agentId, ym])
  const rebateUsd = rks ? sheetRebate : rebateIn
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const rows: MonthRow[] = useMemo(() => {
    const keys = new Set<string>([...months.map((m) => m.month.slice(0, 7)), ...bookings.keys()])
    return [...keys].sort().reverse().slice(0, 12).map((k) => {
      const m = months.find((x) => x.month.slice(0, 7) === k) ?? null
      const s = m ? stepOf(m) : null
      return { ym: k, c: bookings.get(k) ?? emptyCounts(), m, step: s?.step ?? null, lines: s?.lines ?? 0, unmatched: s?.unmatched ?? 0 }
    })
  }, [months, bookings, stepOf])

  const start = async (k: string) => {
    setBusy(true); setMsg(null)
    const { error } = await supabase.rpc('soa_open', { p_agent: agentId, p_month: `${k}-01` })
    setBusy(false)
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: `${monthTitle(k)} statement started for ${name}.` })
    if (!error) onChanged()
  }
  const markSent = async (m: M) => {
    const note = window.prompt('Note for the record (optional): how or to whom was it sent?')
    if (note === null) return
    setBusy(true); setMsg(null)
    const { error } = await supabase.rpc('soa_mark_sent', { p_month: m.id, p_note: note })
    setBusy(false)
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: `${monthTitle(m.month.slice(0, 7))} marked as sent.` })
    if (!error) onChanged()
  }
  /** Its balance is in a later approved SOA, which settles both. */
  const carriedOn = (m: M) => months.some((n) => n.id === m.carried_to_soa_id && (n.status === 'Finalised' || n.status === 'Completed'))
  /** The one next thing to do in a month. */
  const actionOf = (r: MonthRow): Act | null => {
    const page = `/soa/${agentId}/${r.ym}`
    const mon = monthTitle(r.ym).split(' ')[0]
    if (rks) {
      if (!r.m) return r.c.n ? { label: 'Open the sheet', to: page, hint: `${mon} has ${r.c.n} booking${r.c.n === 1 ? '' : 's'} and no SOA yet.` } : null
      if (r.step === 'Draft' || r.step === 'Matched') return { label: 'Check and approve', to: page, hint: `${mon} is open. Check the sheet, add any credit ${name} asked for, then approve it.` }
      if (r.step === 'Sent' && carriedOn(r.m)) return null
      if (r.step === 'Sent') return { label: 'Mark settled', to: page, hint: `${mon} is with ${name}. Mark it settled when the payment is in.` }
    }
    if (!r.m) return r.c.n ? { label: 'Start statement', run: () => void start(r.ym), hint: `${mon} has ${r.c.n} booking${r.c.n === 1 ? '' : 's'} and no statement yet. Start it to build the statement from the bookings.` } : null
    switch (r.step) {
      case 'Draft': return r.lines === 0
        ? { label: 'Upload statement', to: page, hint: `${mon} is open but has no lines. Upload ${name}’s statement to start matching.` }
        : { label: `Match ${r.unmatched} line${r.unmatched === 1 ? '' : 's'}`, to: page, hint: `${mon} has ${r.unmatched} line${r.unmatched === 1 ? '' : 's'} that don’t match yet.` }
      case 'Matched': return { label: 'Approve', to: page, hint: `Every line in ${mon} matches. Approve it on the month page.` }
      case 'Approved': return { label: 'Mark as sent', run: () => void markSent(r.m as M), hint: `${mon} is approved. Mark it as sent once it has gone to ${name}.` }
      case 'Sent': return { label: 'Mark settled', to: page, hint: `${mon} is with ${name}. Mark it settled when the payment is in.` }
      default: return null
    }
  }
  // the oldest month still open, else the newest month waiting to be started
  const next = [...rows].reverse().find((r) => r.m && r.step !== 'Settled' && actionOf(r)) ?? rows.find((r) => !r.m && r.c.n > 0) ?? null
  const nextAct = next ? actionOf(next) : null
  const cur = bookings.get(ym) ?? emptyCounts()
  const total = [...bookings.values()].reduce((a, c) => { a.n += c.n; a.prepaid += c.prepaid; a.collect += c.collect; a.notSet += c.notSet; return a }, emptyCounts())
  // an approved RKS month whose balance went into a later approved one is settled there, so it is counted once
  const openMonths = months.filter((m) => m.status !== 'Completed')
  const openBal = openMonths.filter((m) => !rks || (m.status === 'Finalised' && !carriedOn(m))).reduce((s, m) => s + Number(m.net_payable ?? 0), 0)
  const btn = 'inline-flex h-9 items-center rounded-btn px-3.5 text-[13px] font-semibold disabled:opacity-50'

  return (
    <section aria-label={`${name} statements`} className="rounded-card border border-border bg-surface px-5 py-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="text-[18px] font-semibold text-text">{name}</h2><p className="mt-0.5 text-[12.5px] text-text-muted">Agent statement of account · USD</p></div>
        <Link to={`/agents/${agentId}`} className="inline-flex h-8 items-center rounded-btn border border-border px-3 text-[12.5px] font-medium text-text hover:bg-accent-tint">Agent profile</Link>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-card border border-row-line bg-surface-head px-3.5 py-3">
          <p className="text-[12px] text-text-muted">Bookings in {monthTitle(ym)}</p>
          <p className="mt-1 font-mono text-[20px] font-semibold text-text"><CountUp value={cur.n} /></p>
          <p className="text-[11.5px] text-text-muted">{cur.n ? `${cur.collect} collect · ${cur.prepaid} prepaid${cur.notSet ? ` · ${cur.notSet} not set` : ''}` : `${total.n} in all · ${total.collect} collect · ${total.prepaid} prepaid`}</p>
        </div>
        {admin && (
          <div className="rounded-card border border-row-line bg-surface-head px-3.5 py-3">
            <p className="text-[12px] text-text-muted">Rebate due, {monthTitle(ym)}</p>
            <p className="mt-1 font-mono text-[20px] font-semibold text-text">{rebateUsd === null ? '—' : <CountUp value={amountIn('USD', rebateUsd)} />}</p>
            <p className="text-[11.5px] text-text-muted">Collect bookings only</p>
          </div>
        )}
        <div className="rounded-card border border-row-line bg-surface-head px-3.5 py-3">
          <p className="text-[12px] text-text-muted">Open balance</p>
          <p className="mt-1 font-mono text-[20px] font-semibold text-text"><CountUp value={amountIn('USD', openBal)} /></p>
          <p className="text-[11.5px] text-text-muted">Months not settled yet</p>
        </div>
      </div>

      {next && nextAct && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-card bg-accent-tint px-4 py-3">
          <p className="text-[13px] text-text"><b className="font-semibold text-accent">Next:</b> {nextAct.hint}</p>
          {nextAct.to
            ? <Link to={nextAct.to} className={`${btn} bg-accent text-accent-ink hover:bg-accent-hover`}>{nextAct.label}</Link>
            : <button type="button" disabled={busy} onClick={nextAct.run} className={`${btn} bg-accent text-accent-ink hover:bg-accent-hover`}>{nextAct.label}</button>}
        </div>
      )}
      {msg && <p className={`mt-3 text-[12.5px] ${msg.ok ? 'text-success' : 'text-danger'}`}>{msg.text}</p>}

      <h3 className="mb-1 mt-5 text-[13px] font-semibold text-text-2">Months</h3>
      <div>
        {rows.map((r) => {
          const a = actionOf(r)
          const record = r.m && r.step === 'Sent' && r.m.sent_by ? `Sent by ${r.m.sent_by}` : r.m?.finalised_by && (r.step === 'Approved' || r.step === 'Settled') ? `Approved by ${r.m.finalised_by}` : ''
          return (
            <div key={r.ym} className={`grid grid-cols-[110px_minmax(0,1fr)] items-center gap-x-4 gap-y-2 border-t border-row-line py-3 sm:grid-cols-[120px_minmax(0,1fr)_150px]`}>
              <div>
                {r.m ? <Link to={`/soa/${agentId}/${r.ym}`} className="block font-semibold text-text hover:text-accent hover:underline">{monthTitle(r.ym).replace(/^(\w{3})\w*/, '$1')}</Link> : <span className="block font-semibold text-text">{monthTitle(r.ym).replace(/^(\w{3})\w*/, '$1')}</span>}
                <span className="block text-[12px] text-text-muted">
                  {r.c.n ? `${r.c.n} booking${r.c.n === 1 ? '' : 's'}` : 'No bookings'}{r.m && !rks ? ` · ${r.lines} line${r.lines === 1 ? '' : 's'}` : ''}
                </span>
                {r.c.n > 0 && <span className="mt-0.5 flex flex-wrap gap-1">
                  {r.c.collect > 0 && <span className="rounded-chip bg-chip-transit-bg px-1.5 text-[10.5px] font-semibold text-chip-transit-fg">{r.c.collect} collect</span>}
                  {r.c.prepaid > 0 && <span className="rounded-chip bg-chip-customs-bg px-1.5 text-[10.5px] font-semibold text-chip-customs-fg">{r.c.prepaid} prepaid</span>}
                  {r.c.notSet > 0 && <span className="rounded-chip bg-chip-booked-bg px-1.5 text-[10.5px] font-semibold text-chip-booked-fg">{r.c.notSet} not set</span>}
                </span>}
              </div>
              <div className="min-w-0">
                {r.step ? <StepBar step={r.step} rks={rks} /> : <span className="text-[12.5px] text-text-muted">Not started</span>}
                {record && <p className="mt-1 text-[11.5px] text-text-muted">{record}{r.m?.net_payable !== null && r.m?.net_payable !== undefined ? ` · net ${amountIn('USD', r.m.net_payable)}` : ''}</p>}
              </div>
              <div className="col-span-2 sm:col-span-1 sm:justify-self-end">
                {a ? (a.to
                  ? <Link to={a.to} className="text-[13px] font-medium text-link hover:underline">{a.label}</Link>
                  : <button type="button" disabled={busy} onClick={a.run} className="text-[13px] font-medium text-link hover:underline disabled:opacity-50">{a.label}</button>)
                  : r.m ? <Link to={`/soa/${agentId}/${r.ym}`} className="text-[13px] font-medium text-link hover:underline">{rks ? 'Open' : 'Open · A4 PDF'}</Link> : null}
              </div>
            </div>
          )
        })}
        {rows.length === 0 && <p className="border-t border-row-line py-6 text-center text-[13px] text-text-muted">No bookings or statements for {name} yet.</p>}
      </div>
      <p className="mt-3 text-[11.5px] text-text-muted">{rks ? 'A booking counts in the month of its booking date. Collect: we invoice the rebate to the agent. Prepaid: a credit goes in only when the agent asks.' : 'Collect: HBL and MBL collect. Prepaid: MBL prepaid, so only Sell and Buy count, no rebate. A booking counts in the month it was booked.'}</p>
    </section>
  )
}
