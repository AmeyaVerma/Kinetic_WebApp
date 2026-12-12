import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../../lib/supabaseClient'
import { Loading } from '../../ui/Loading'
import { useAccess } from '../../../lib/access'
import { monthTitle } from '../../../lib/soa'
import { PageHeader } from '../../ui/PageHeader'
import { useCompanyKind } from '../../../lib/company'
import { Chip } from '../../ui/Chip'
import { amountIn, AdminTag, LockPage, thCls, useIsAdmin } from '../shared'
import { Stepper } from './Stepper'
import { STEPS, STEP_CHIP, agentStep, type Step } from './soaSteps'

/**
 * SOA option B, the hub (one per company). Admin only: the tables behind it are cut by RLS, and anyone else gets the lock page.
 * Two lists, Agents and Customers, each with the step of the latest month. The five counters at the top count months by step.
 */
interface M { id: string; agent_id: string; month: string; status: string; currency: string; net_payable: number | null; sent_at: string | null }
interface L { month_id: string; status: string; overhead: boolean; accepted: boolean }
interface CM { party_id: string; month: string; status: Step; currency: string }
interface Open { party_id: string | null; party_name: string | null; currency: string; grand_total: number | null }

export function SoaHub() {
  const kinetic = useCompanyKind() === 'kinetic'
  const admin = useIsAdmin()
  const access = useAccess()
  const allowed = admin || access.can('soa.page.view')
  const [tab, setTab] = useState<'agents' | 'customers'>('agents')
  const [agents, setAgents] = useState<{ id: string; name: string }[]>([])
  const [months, setMonths] = useState<M[] | null>(null)
  const [lines, setLines] = useState<L[]>([])
  const [cms, setCms] = useState<CM[]>([])
  const [open, setOpen] = useState<Open[]>([])
  // #110: every customer with a booking is listed, not only those with an unpaid invoice (like the Agents tab)
  const [booked, setBooked] = useState<{ party_id: string; name: string; n: number }[]>([])
  const [q, setQ] = useState('')

  useEffect(() => {
    if (!allowed) return
    void (async () => {
      const [a, m, c, inv, sh] = await Promise.all([
        supabase.from('agents').select('id, name').eq('is_test', false).order('name').limit(2000),
        supabase.from('soa_months').select('id, agent_id, month, status, currency, net_payable, sent_at').order('month', { ascending: false }).limit(3000),
        supabase.from('soa_customer_months').select('party_id, month, status, currency').order('month', { ascending: false }).limit(3000),
        supabase.from('invoices').select('party_id, party_name, currency, grand_total').eq('type', 'AR').eq('doc_kind', 'Tax Invoice').not('status', 'in', '("Paid","Cancelled","Void","Draft")').eq('is_test', false).is('deleted_at', null).limit(5000),
        supabase.from('ff_shipments').select('booking_party_id, customer_name, is_test, workflow_status').not('booking_party_id', 'is', null).limit(20000),
      ])
      const bm = new Map<string, { party_id: string; name: string; n: number }>()
      for (const r of ((sh.error ? [] : sh.data) as { booking_party_id: string; customer_name: string | null; is_test: boolean | null; workflow_status: string | null }[] | null) ?? []) {
        if (r.is_test || r.workflow_status === 'Cancelled') continue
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
      setMonths(ms)
      setCms(c.error ? [] : ((c.data as unknown as CM[]) ?? []))
      setOpen((inv.data as unknown as Open[]) ?? [])
      const mids = ms.map((x) => x.id)
      const ls: L[] = []
      for (let i = 0; i < mids.length; i += 100) {
        const { data } = await supabase.from('soa_lines').select('month_id, status, overhead, accepted').in('month_id', mids.slice(i, i + 100)).limit(50000)
        ls.push(...((data as L[]) ?? []))
      }
      setLines(ls)
    })()
  }, [allowed])

  const stepOf = useMemo(() => {
    const per = new Map<string, { n: number; un: number }>()
    for (const l of lines) { const p = per.get(l.month_id) ?? { n: 0, un: 0 }; p.n++; if (l.status === 'Not matched' && !l.overhead && !l.accepted) p.un++; per.set(l.month_id, p) }
    return (m: M): Step => agentStep(m, per.get(m.id)?.un ?? 0, per.get(m.id)?.n ?? 0)
  }, [lines])

  const counts = useMemo(() => {
    const c: Record<Step, number> = { Draft: 0, Matched: 0, Approved: 0, Sent: 0, Settled: 0 }
    for (const m of months ?? []) c[stepOf(m)]++
    for (const m of cms) c[m.status]++
    return c
  }, [months, cms, stepOf])

  const agentRows = useMemo(() => agents.map((a) => {
    const mine = (months ?? []).filter((m) => m.agent_id === a.id)
    const latest = mine[0]
    return { ...a, latest, step: latest ? stepOf(latest) : null, owed: mine.filter((m) => m.status !== 'Completed').reduce((s, m) => s + Number(m.net_payable ?? 0), 0), n: mine.length }
  }).filter((r) => r.n > 0 || !q).filter((r) => r.name.toLowerCase().includes(q.toLowerCase())), [agents, months, stepOf, q])

  const custRows = useMemo(() => {
    const by = new Map<string, { id: string; name: string; inr: number; usd: number; n: number; bookings: number }>()
    for (const b of booked) by.set(b.party_id, { id: b.party_id, name: b.name || '—', inr: 0, usd: 0, n: 0, bookings: b.n })
    for (const o of open) {
      if (!o.party_id) continue
      const r = by.get(o.party_id) ?? { id: o.party_id, name: o.party_name ?? '—', inr: 0, usd: 0, n: 0, bookings: 0 }
      if (r.name === '—' && o.party_name) r.name = o.party_name
      if (o.currency === 'INR') r.inr += Number(o.grand_total ?? 0); else if (o.currency === 'USD') r.usd += Number(o.grand_total ?? 0)
      r.n++
      by.set(o.party_id, r)
    }
    // owing customers first (largest first), then the rest by name
    return [...by.values()].filter((r) => r.name.toLowerCase().includes(q.toLowerCase()))
      .sort((a, b) => (b.inr + b.usd * 80) - (a.inr + a.usd * 80) || a.name.localeCompare(b.name)).map((r) => ({ ...r, latest: cms.find((c) => c.party_id === r.id) }))
  }, [open, booked, cms, q])

  if (!allowed) return <LockPage title="SOA" what="SOA" />
  if (!months) return <Loading />

  return (
    <div className="space-y-4" data-testid="soa-hub">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <PageHeader title="Statements of account" subtitle="One statement per party and month. Each month goes Draft, Matched, Approved, Sent, Settled. Admin only." tag={<AdminTag />} />
        <div className="flex flex-wrap gap-2">
          {kinetic && <Link to="/soa/nvocc" className="rounded-btn border border-border px-3 py-1.5 text-[12px] font-medium text-text hover:bg-accent-tint">NVOCC agent settlement</Link>}
          <Link to="/soa/reports" className="rounded-btn border border-border px-3 py-1.5 text-[12px] font-medium text-text hover:bg-accent-tint">SOA reports</Link>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {STEPS.map((s) => (
          <div key={s} className="rounded-card border border-border bg-surface px-4 py-3">
            <Chip variant={STEP_CHIP[s]}>{s}</Chip>
            <p className="mt-2 font-mono text-[22px] font-semibold text-text">{counts[s]}</p>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {(['agents', 'customers'] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={`rounded px-3 py-1.5 text-[13px] font-medium ${tab === t ? 'bg-accent-tint text-accent' : 'text-text-muted hover:bg-accent-tint'}`}>{t === 'agents' ? 'Agents' : 'Customers'}</button>
        ))}
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a party" className="ml-auto w-60 rounded-input border border-border bg-surface px-3 py-1.5 text-[13px] text-text" />
      </div>

      {tab === 'agents' ? (
        <div className="overflow-x-auto rounded-card border border-border bg-surface">
          <table className="w-full text-[12px]">
            <thead><tr className="bg-surface-head"><th className={thCls}>Agent</th><th className={thCls}>Latest month</th><th className={thCls}>Step</th><th className={`${thCls} text-right`}>Open balance (USD)</th><th className={thCls} /></tr></thead>
            <tbody>
              {agentRows.map((r) => (
                <tr key={r.id} className="h-11 border-t border-border">
                  <td className="px-3 text-text">{r.name}</td>
                  <td className="px-3 text-text-2">{r.latest ? monthTitle(r.latest.month.slice(0, 7)) : 'No statement yet'}</td>
                  <td className="px-3">{r.step ? <Stepper step={r.step} compact /> : <span className="text-text-muted">—</span>}</td>
                  <td className="px-3 text-right font-mono text-text">{r.n ? amountIn('USD', r.owed) : '—'}</td>
                  <td className="px-3 text-right"><Link className="text-link hover:underline" to={`/soa/party/agent/${r.id}`}>Open statement</Link></td>
                </tr>
              ))}
              {agentRows.length === 0 && <tr><td colSpan={5} className="px-4 py-8 text-center text-text-muted">No agents found.</td></tr>}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-card border border-border bg-surface">
          <table className="w-full text-[12px]">
            <thead><tr className="bg-surface-head"><th className={thCls}>Customer</th><th className={`${thCls} text-right`}>Bookings</th><th className={`${thCls} text-right`}>Open invoices</th><th className={`${thCls} text-right`}>Outstanding INR</th><th className={`${thCls} text-right`}>Outstanding USD</th><th className={thCls}>Latest step</th><th className={thCls} /></tr></thead>
            <tbody>
              {custRows.map((r) => (
                <tr key={r.id} className="h-11 border-t border-border">
                  <td className="px-3 text-text">{r.name}</td>
                  <td className="px-3 text-right font-mono text-text-2">{r.bookings || '—'}</td>
                  <td className="px-3 text-right font-mono text-text-2">{r.n || '—'}</td>
                  <td className="px-3 text-right font-mono text-text">{r.inr ? amountIn('INR', r.inr, 0) : '—'}</td>
                  <td className="px-3 text-right font-mono text-text">{r.usd ? amountIn('USD', r.usd, 0) : '—'}</td>
                  <td className="px-3">{r.latest ? <Stepper step={r.latest.status} compact /> : <span className="text-text-muted">No statement yet</span>}</td>
                  <td className="px-3 text-right"><Link className="text-link hover:underline" to={`/soa/party/customer/${r.id}`}>Open statement</Link></td>
                </tr>
              ))}
              {custRows.length === 0 && <tr><td colSpan={7} className="px-4 py-8 text-center text-text-muted">No customers found.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
