import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowUpRight, Search, X } from 'lucide-react'
import { Bars, Panel, RankBars, VIZ } from '../../reports/ops/Charts'
import { monthShort } from '../../reports/ops/opsReportData'
import { amountIn } from '../shared'
import { useFinanceFilters } from './financeFilters'
import { useFinanceAccess } from './financeAccess'
import { FeedView, FinTable, RuleNote, splitLabel, useFeed, type FinCol } from './ui'
import { ALL_FROM, ALL_TO, staffAp, staffAr, staffReceipts } from './staffFinanceApi'
import {
  AGE_BUCKETS, ageing, byParty, collectionSpeed, daysLate, bucketOf, dueByWeek, fyQuarter, inr, inrShort, monthsBetween, perMonth, registerTotals, zohoDocUrl,
  type AgeBucket, type Ageing, type ApDoc, type ArDoc, type PartyBalance, type Receipt,
} from './staffFinanceCalc'

/**
 * RKS Finance for staff (Ameya, 19 Dec): "make a screen for finance that shows the important things to staff too while the gp is hidden",
 * "each card, report, button should be pressable". Overview, Sales register, Receivables (debtors), Payables (creditors), Purchase register
 * and the reports below. Every list comes from SQL 1960, which has no sell rate, rebate, cost line, GP or margin. Sales and purchase TOTALS
 * are Admin only ("sales and purchase total only for admin"): staff see the documents and their counts; receivable and payable balances
 * (debtors, creditors) are shown to staff. The page is open to Admins and to the staff an Admin ticks (Ameya: him and Sudarshan).
 */

const AGE_COLORS = ['var(--viz-3)', 'var(--viz-1)', 'var(--viz-5)', 'var(--viz-6)', 'var(--viz-8)']
const splitOf = <T,>(rows: T[], get: (r: T) => { currency: string; amount: number }) =>
  rows.reduce<Record<string, number>>((o, r) => { const g = get(r); o[g.currency] = (o[g.currency] ?? 0) + g.amount; return o }, {})

/* ── small pieces ────────────────────────────────────────────────────────────── */

/** A headline card: the whole card is a button that opens what the number counts. */
export function KpiCard({ label, value, sub, color, onOpen, tone }: { label: string; value: ReactNode; sub?: ReactNode; color: string; onOpen?: () => void; tone?: 'bad' | 'good' }) {
  const body = (
    <>
      <span className="absolute inset-x-0 top-0 h-1" style={{ background: color }} />
      <div className="flex items-start justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-text-muted">{label}</span>
        {onOpen && <ArrowUpRight size={15} className="text-text-muted transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-accent" />}
      </div>
      <div className={`mt-2 font-display text-[26px] font-bold leading-8 tracking-tight ${tone === 'bad' ? 'text-danger' : tone === 'good' ? 'text-success' : 'text-text'}`}>{value}</div>
      {sub && <div className="mt-1 text-[12px] text-text-2">{sub}</div>}
    </>
  )
  const cls = 'group relative overflow-hidden rounded-card border border-border bg-surface px-4 pb-3.5 pt-4 text-left'
  return onOpen
    ? <button type="button" onClick={onOpen} className={`${cls} transition-shadow hover:border-accent hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent`}>{body}</button>
    : <div className={cls}>{body}</div>
}

/** Open balances by age as one bar; each part, and each chip under it, filters the list. */
export function AgeStrip({ data, active, onPick, money = true }: { data: Ageing[]; active?: AgeBucket | 'overdue' | null; onPick?: (b: AgeBucket | 'overdue' | null) => void; money?: boolean }) {
  const total = data.reduce((s, d) => s + (money ? d.inr : d.count), 0)
  return (
    <div className="space-y-2.5">
      <div className="flex h-3.5 w-full overflow-hidden rounded-full bg-surface-head">
        {data.map((d, i) => {
          const v = money ? d.inr : d.count
          return v > 0 ? <button key={d.bucket} type="button" title={`${d.bucket}: ${money ? inr(d.inr) : d.count}`} onClick={() => onPick?.(active === d.bucket ? null : d.bucket)}
            className={`h-full transition-opacity ${active && active !== d.bucket && !(active === 'overdue' && i > 0) ? 'opacity-30' : ''}`} style={{ width: `${(v / Math.max(total, 1)) * 100}%`, background: AGE_COLORS[i] }} /> : null
        })}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {data.map((d, i) => (
          <button key={d.bucket} type="button" onClick={() => onPick?.(active === d.bucket ? null : d.bucket)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] transition-colors ${active === d.bucket || (active === 'overdue' && i > 0) ? 'border-accent bg-accent-tint text-accent' : 'border-border text-text-2 hover:bg-surface-head'}`}>
            <span className="h-2 w-2 rounded-full" style={{ background: AGE_COLORS[i] }} />{d.bucket}
            <b className="font-mono font-semibold text-text">{money ? inrShort(d.inr) : d.count}</b>
            <span className="text-text-muted">· {d.count}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

function Seg<K extends string>({ value, options, onChange }: { value: K; options: [K, string][]; onChange: (k: K) => void }) {
  return (
    <span className="inline-flex rounded-btn border border-border bg-surface p-0.5" role="group">
      {options.map(([k, l]) => <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)}
        className={`rounded px-3 py-1 text-[12px] font-medium ${value === k ? 'bg-accent text-accent-ink shadow-sm' : 'text-text-2 hover:text-text'}`}>{l}</button>)}
    </span>
  )
}

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label className="relative inline-flex items-center">
      <Search size={13} className="absolute left-2.5 text-text-muted" />
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder}
        className="w-64 rounded-input border border-border bg-surface py-1.5 pl-8 pr-2 text-[12px] text-text" />
    </label>
  )
}

function Chip({ children, onClear }: { children: ReactNode; onClear: () => void }) {
  return <span className="inline-flex items-center gap-1 rounded-full bg-accent-tint px-2.5 py-1 text-[12px] text-accent">{children}<button type="button" aria-label="Clear" onClick={onClear}><X size={12} /></button></span>
}

const StatusPill = ({ s }: { s: string }) => {
  const tone = s === 'Paid' ? 'text-success border-current' : s === 'Overdue' ? 'text-danger border-current' : s === 'Part paid' ? 'text-warning border-current' : 'text-text-2 border-border'
  return <span className={`inline-block rounded-full border px-2 py-0.5 text-[11px] ${tone}`}>{s}</span>
}

/** Where a document's row goes: its booking in the ERP, else the document in Zoho. */
function useOpenDoc() {
  const nav = useNavigate()
  return (d: { src?: 'erp' | 'zoho'; kind: 'invoice' | 'bill'; doc_id: string; booking_ref: string | null }) => {
    if (d.booking_ref) nav(`/freight/${encodeURIComponent(d.booking_ref)}${d.src === 'erp' ? '?tab=invoicing' : ''}`)
    else if (d.src !== 'erp') window.open(zohoDocUrl(d.kind, d.doc_id), '_blank', 'noopener')
  }
}

/** ?party= and ?age= on the address, so a card or a bar opens the list already filtered and the back button works. */
function useListParams() {
  const [params, setParams] = useSearchParams()
  const set = (k: string, v: string | null) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); setParams(n, { replace: true }) }
  const age = params.get('age') as AgeBucket | 'overdue' | null
  return { party: params.get('party'), age: age === 'overdue' || AGE_BUCKETS.includes(age as AgeBucket) ? age : null, view: params.get('view'), set }
}
const inAge = (late: number, age: AgeBucket | 'overdue' | null) => !age || (age === 'overdue' ? late > 0 : bucketOf(late) === age)
const matches = (q: string, ...xs: (string | null | undefined)[]) => !q || xs.some((x) => (x ?? '').toLowerCase().includes(q.toLowerCase()))

/* ── Overview ────────────────────────────────────────────────────────────────── */

export function FinanceOverview() {
  const f = useFinanceFilters()
  const a = useFinanceAccess()
  const nav = useNavigate()
  const go = (path: string, extra?: Record<string, string>) => { const p = new URLSearchParams(f.qs); for (const [k, v] of Object.entries(extra ?? {})) p.set(k, v); nav({ pathname: path, search: p.toString() }) }
  const seeAr = a.see('fin.receivables'), seeAp = a.see('fin.payables'), seeSales = a.see('fin.sales_register'), seeBuy = a.see('fin.purchases')
  const fy = useMemo(() => { const y = Number(f.today.slice(0, 4)), m = Number(f.today.slice(5, 7)); const s = m >= 4 ? y : y - 1; return { from: `${s}-04-01`, to: `${s + 1}-03-31` } }, [f.today])
  const none = Promise.resolve({ state: 'ready' as const, data: [], source: 'erp' as const, asOf: '' })
  const openAr = useFeed(() => (seeAr ? staffAr('open', ALL_FROM, ALL_TO) : none), [seeAr])
  const openAp = useFeed(() => (seeAp ? staffAp('open', ALL_FROM, ALL_TO) : none), [seeAp])
  const sales = useFeed(() => (seeSales ? staffAr('period', fy.from, f.today) : none), [seeSales, fy.from, f.today])
  const buys = useFeed(() => (seeBuy ? staffAp('period', fy.from, f.today) : none), [seeBuy, fy.from, f.today])
  const receipts = useFeed(() => (seeAr ? staffReceipts(fy.from, f.today) : none), [seeAr, fy.from, f.today])
  const ready = <T,>(x: { state: string; data?: T } | undefined): T | null => (x?.state === 'ready' ? (x as { data: T }).data : null)
  const ar = ready<ArDoc[]>(openAr), ap = ready<ApDoc[]>(openAp), sl = ready<ArDoc[]>(sales), bl = ready<ApDoc[]>(buys), rc = ready<Receipt[]>(receipts)
  const inPeriod = (d: string | null) => !!d && d >= f.query.from && d <= f.query.to
  const months = monthsBetween(fy.from, f.today.slice(0, 7) + '-01')
  const arAge = ar ? ageing(ar, (r) => ({ due: r.due_date, date: r.doc_date, inr: r.balance_inr }), f.today) : null
  const apAge = ap ? ageing(ap, (r) => ({ due: r.due_date, date: r.doc_date, inr: r.balance_inr }), f.today) : null
  const sum = (xs: number[]) => xs.reduce((s, v) => s + v, 0)
  const weekEnd = new Date(Date.parse(f.today + 'T00:00:00Z') + 6 * 86_400_000).toISOString().slice(0, 10)
  const dots = '…'
  const periodSales = sl?.filter((r) => inPeriod(r.doc_date)) ?? null
  const periodBills = bl?.filter((r) => inPeriod(r.doc_date)) ?? null
  const periodReceipts = rc?.filter((r) => inPeriod(r.received_on)) ?? null

  return (
    <div className="space-y-4" data-testid="finance-money-overview">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {seeAr && <KpiCard label="Customers owe us" color={VIZ[0]} value={ar ? inrShort(sum(ar.map((r) => r.balance_inr))) : dots}
          sub={ar ? `${ar.length} open invoice${ar.length === 1 ? '' : 's'}, ${byParty(ar, (r) => ({ party: r.party, due: r.due_date, date: r.doc_date, inr: r.balance_inr }), f.today).length} customers` : undefined}
          onOpen={() => go('/finance/receivables')} />}
        {seeAr && <KpiCard label="Overdue from customers" color={VIZ[7]} tone={arAge && sum(arAge.slice(1).map((x) => x.inr)) > 0 ? 'bad' : undefined}
          value={arAge ? inrShort(sum(arAge.slice(1).map((x) => x.inr))) : dots} sub={arAge ? `${sum(arAge.slice(1).map((x) => x.count))} invoices past their due date` : undefined}
          onOpen={() => go('/finance/receivables', { age: 'overdue' })} />}
        {seeAp && <KpiCard label="We owe vendors" color={VIZ[1]} value={ap ? inrShort(sum(ap.map((r) => r.balance_inr))) : dots}
          sub={ap ? `${ap.length} open bill${ap.length === 1 ? '' : 's'}, ${apAge ? inrShort(sum(apAge.slice(1).map((x) => x.inr))) : ''} overdue` : undefined}
          onOpen={() => go('/finance/payables')} />}
        {seeAp && <KpiCard label="Due to vendors in 7 days" color={VIZ[4]}
          value={ap ? inrShort(sum(ap.filter((r) => { const d = r.due_date ?? r.doc_date ?? ''; return d >= f.today && d <= weekEnd }).map((r) => r.balance_inr))) : dots}
          sub="Bills falling due this week" onOpen={() => go('/finance/reports/payments-due')} />}
        {seeAr && <KpiCard label="Collected" color={VIZ[2]} tone="good" value={periodReceipts ? (Object.keys(splitOf(periodReceipts, (r) => ({ currency: r.currency, amount: r.amount }))).length > 1 ? splitLabel(splitOf(periodReceipts, (r) => ({ currency: r.currency, amount: r.amount }))) : inrShort(sum(periodReceipts.map((r) => r.amount)))) : dots}
          sub={periodReceipts ? `${periodReceipts.length} payments in ${f.label.split(' (')[0].toLowerCase()}, TDS ${inrShort(sum(periodReceipts.map((r) => r.tds)))}` : undefined}
          onOpen={() => go('/finance/reports/payments-received')} />}
        {seeSales && <KpiCard label="Invoices raised" color={VIZ[5]} value={periodSales ? (a.full ? inrShort(sum(periodSales.map((r) => r.total_inr))) : periodSales.length) : dots}
          sub={periodSales ? (a.full ? `${periodSales.length} documents in ${f.label.split(' (')[0].toLowerCase()}` : `documents in ${f.label.split(' (')[0].toLowerCase()}`) : undefined}
          onOpen={() => go('/finance/sales-register')} />}
        {seeBuy && <KpiCard label="Bills received" color={VIZ[6]} value={periodBills ? (a.full ? inrShort(sum(periodBills.map((r) => r.total_inr))) : periodBills.length) : dots}
          sub={periodBills ? (a.full ? `${periodBills.length} Zoho bills in ${f.label.split(' (')[0].toLowerCase()}` : `Zoho bills in ${f.label.split(' (')[0].toLowerCase()}`) : undefined}
          onOpen={() => go('/finance/purchases')} />}
        {seeAr && <KpiCard label="Average days to collect" color={VIZ[3]} value={rc ? (rc.length ? `${Math.round(sum(rc.map((r) => r.days_to_collect ?? 0)) / rc.length)} days` : 'None yet') : dots}
          sub="From invoice date to money in, this financial year" onOpen={() => go('/finance/reports/collection-speed')} />}
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        {seeAr && <Panel title="What customers owe, by age" right={<button type="button" className="text-[12px] text-accent hover:underline" onClick={() => go('/finance/reports/receivables-ageing')}>Ageing report</button>}>
          {arAge ? <AgeStrip data={arAge} onPick={(b) => go('/finance/receivables', b ? { age: b } : {})} /> : <p className="text-[12px] text-text-muted">Reading…</p>}
        </Panel>}
        {seeAp && <Panel title="What we owe vendors, by age" right={<button type="button" className="text-[12px] text-accent hover:underline" onClick={() => go('/finance/reports/payables-ageing')}>Ageing report</button>}>
          {apAge ? <AgeStrip data={apAge} onPick={(b) => go('/finance/payables', b ? { age: b } : {})} /> : <p className="text-[12px] text-text-muted">Reading…</p>}
        </Panel>}
        {seeAr && <Panel title="Top debtors" note="Click a customer for their open invoices.">
          {ar ? <RankBars unit="" color={VIZ[0]} limit={8} onPick={(p) => go('/finance/receivables', { party: p, view: 'invoice' })}
            items={byParty(ar, (r) => ({ party: r.party, due: r.due_date, date: r.doc_date, inr: r.balance_inr }), f.today).map((p) => ({ label: p.party, value: Math.round(p.inr), sub: p.overdueInr > 0 ? `${inrShort(p.overdueInr)} overdue` : 'not overdue' }))} /> : null}
        </Panel>}
        {seeAp && <Panel title="Top creditors" note="Click a vendor for their open bills.">
          {ap ? <RankBars unit="" color={VIZ[1]} limit={8} onPick={(p) => go('/finance/payables', { party: p, view: 'bill' })}
            items={byParty(ap, (r) => ({ party: r.vendor, due: r.due_date, date: r.doc_date, inr: r.balance_inr }), f.today).map((p) => ({ label: p.party, value: Math.round(p.inr), sub: p.overdueInr > 0 ? `${inrShort(p.overdueInr)} overdue` : 'not overdue' }))} /> : null}
        </Panel>}
        {seeAr && <Panel title="Money collected by month" note="Payments recorded against invoices, this financial year (₹). Click the report for each payment.">
          {rc ? <button type="button" className="block w-full text-left" onClick={() => go('/finance/reports/payments-received', { p: 'this-fy' })}>
            <Bars height={200} x="label" data={perMonth(rc, (r) => ({ date: r.received_on, inr: r.currency === 'INR' ? r.amount : 0 }), months, true).map((m) => ({ label: monthShort(m.month), v: m.inr }))}
              series={[{ key: 'v', label: 'Collected (₹)', color: VIZ[2] }]} />
          </button> : null}
        </Panel>}
        {seeSales && <Panel title={a.full ? 'Sales and purchases by month' : 'Invoices and bills by month'} note={a.full ? 'Admin only: sales (ERP and Zoho invoices) and purchases (Zoho bills) in ₹, this financial year.' : 'How many documents, this financial year. Amounts are for an Admin.'}>
          {sl ? (() => {
            const s = perMonth(sl, (r) => ({ date: r.doc_date, inr: r.total_inr }), months, a.full)
            const b = bl ? perMonth(bl, (r) => ({ date: r.doc_date, inr: r.total_inr }), months, a.full) : null
            const data = s.map((m, i) => ({ label: monthShort(m.month), s: a.full ? m.inr : m.count, b: b ? (a.full ? b[i].inr : b[i].count) : 0 }))
            return <button type="button" className="block w-full text-left" onClick={() => go('/finance/reports/sales-by-month', { p: 'this-fy' })}>
              <Bars height={200} x="label" data={data} series={[{ key: 's', label: a.full ? 'Sales (₹)' : 'Invoices', color: VIZ[5] }, ...(b ? [{ key: 'b', label: a.full ? 'Purchases (₹)' : 'Bills', color: VIZ[6] }] : [])]} />
            </button>
          })() : null}
        </Panel>}
      </div>
      <RuleNote>Customer balances are issued ERP Tax Invoices less receipts, TDS and credit notes, plus Zoho invoices the ERP did not make. Vendor balances are Zoho bills. GP, sell rates and rebates are not part of this screen.</RuleNote>
    </div>
  )
}

/* ── Receivables / debtors ───────────────────────────────────────────────────── */

const partyCols = (who: string, onPick: (p: string) => void): FinCol<PartyBalance>[] => [
  { key: 'party', label: who, value: (r) => r.party, render: (r) => <button type="button" className="text-left font-medium text-text hover:text-accent hover:underline" onClick={(e) => { e.stopPropagation(); onPick(r.party) }}>{r.party}</button> },
  { key: 'n', label: 'Open', num: true, value: (r) => r.count },
  ...AGE_BUCKETS.map((b, i) => ({ key: `b${i}`, label: b, num: true, value: (r: PartyBalance) => Math.round(r.byBucket[i]), render: (r: PartyBalance) => (r.byBucket[i] ? inr(r.byBucket[i]) : <span className="text-text-muted">—</span>) })),
  { key: 'total', label: 'Balance (₹)', num: true, value: (r) => Math.round(r.inr), render: (r) => <b>{inr(r.inr)}</b> },
  { key: 'late', label: 'Oldest, days late', num: true, value: (r) => Math.max(0, r.oldestLate), render: (r) => (r.oldestLate > 0 ? <span className={r.oldestLate > 60 ? 'text-danger' : ''}>{r.oldestLate}</span> : '—') },
  { key: 'next', label: 'Next due', value: (r) => r.nextDue ?? '' },
]

export function StaffReceivables() {
  const f = useFinanceFilters()
  const lp = useListParams()
  const open = useOpenDoc()
  const [q, setQ] = useState('')
  const feed = useFeed(() => staffAr('open', ALL_FROM, ALL_TO), [])
  const view = lp.view === 'invoice' ? 'invoice' : 'customer'
  return (
    <div className="space-y-4" data-testid="finance-staff-receivables">
      <FeedView feed={feed}>
        {(rows) => {
          const list = rows.filter((r) => (!lp.party || r.party === lp.party) && inAge(daysLate(r.due_date, r.doc_date, f.today), lp.age) && matches(q, r.number, r.party, r.booking_ref))
          const age = ageing(rows.filter((r) => !lp.party || r.party === lp.party), (r) => ({ due: r.due_date, date: r.doc_date, inr: r.balance_inr }), f.today)
          const parties = byParty(list, (r) => ({ party: r.party, due: r.due_date, date: r.doc_date, inr: r.balance_inr }), f.today)
          const total = list.reduce((s, r) => s + r.balance_inr, 0)
          return (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <KpiCard label="Open balance" color={VIZ[0]} value={inrShort(total)} sub={`${list.length} invoices, ${parties.length} customers`} />
                <KpiCard label="Overdue" color={VIZ[7]} tone="bad" value={inrShort(age.slice(1).reduce((s, x) => s + x.inr, 0))} sub="Click to show only overdue" onOpen={() => lp.set('age', lp.age === 'overdue' ? null : 'overdue')} />
                <KpiCard label="Over 90 days" color={VIZ[6]} value={inrShort(age[4].inr)} sub={`${age[4].count} invoices`} onOpen={() => lp.set('age', lp.age === 'Over 90 days' ? null : 'Over 90 days')} />
              </div>
              <Panel title="Ageing" right={<span className="text-[11px] text-text-muted">Click a part to filter</span>}><AgeStrip data={age} active={lp.age} onPick={(b) => lp.set('age', b)} /></Panel>
              <div className="flex flex-wrap items-center gap-2">
                <Seg value={view} options={[['customer', 'By customer'], ['invoice', 'By invoice']]} onChange={(v) => lp.set('view', v === 'customer' ? null : v)} />
                <SearchBox value={q} onChange={setQ} placeholder="Search invoice, customer, booking" />
                {lp.party && <Chip onClear={() => lp.set('party', null)}>{lp.party}</Chip>}
                {lp.age && <Chip onClear={() => lp.set('age', null)}>{lp.age === 'overdue' ? 'Overdue' : lp.age}</Chip>}
              </div>
              {view === 'customer'
                ? <FinTable title="Debtors" subtitle={['Open now, in ₹']} rows={parties} initialSort={{ col: 'total', desc: true }} empty="No customer owes anything for this choice."
                    total={{ party: 'Total', n: parties.reduce((s, p) => s + p.count, 0), total: inr(total), ...Object.fromEntries(AGE_BUCKETS.map((_, i) => [`b${i}`, inr(parties.reduce((s, p) => s + p.byBucket[i], 0))])) }}
                    onRow={(p) => { lp.set('party', p.party); lp.set('view', 'invoice') }} cols={partyCols('Customer', (p) => { lp.set('party', p) })} />
                : <ArTable title="Open invoices" rows={list} today={f.today} onRow={(r) => open({ src: r.src, kind: 'invoice', doc_id: r.doc_id, booking_ref: r.booking_ref })} withTotal />}
            </>
          )
        }}
      </FeedView>
    </div>
  )
}

function ArTable({ title, rows, today, onRow, withTotal, subtitle }: { title: string; rows: ArDoc[]; today?: string; onRow: (r: ArDoc) => void; withTotal: boolean; subtitle?: string[] }) {
  const cols: FinCol<ArDoc>[] = [
    { key: 'no', label: 'Number', value: (r) => r.number, render: (r) => <span className="font-medium text-text">{r.number}</span> },
    { key: 'src', label: 'From', value: (r) => (r.src === 'erp' ? 'ERP' : 'Zoho') },
    { key: 'kind', label: 'Kind', value: (r) => r.doc_kind },
    { key: 'party', label: 'Customer', value: (r) => r.party },
    { key: 'date', label: 'Date', value: (r) => r.doc_date ?? '' },
    { key: 'due', label: 'Due', value: (r) => r.due_date ?? '' },
    ...(today ? [{ key: 'late', label: 'Days late', num: true, value: (r: ArDoc) => Math.max(0, daysLate(r.due_date, r.doc_date, today)) }] : []),
    { key: 'status', label: 'Status', value: (r) => r.status, render: (r) => <StatusPill s={r.status} /> },
    { key: 'cur', label: 'Currency', value: (r) => r.currency },
    { key: 'total', label: 'Invoice total', num: true, value: (r) => r.total, render: (r) => amountIn(r.currency, r.total, 0) },
    { key: 'bal', label: 'Balance', num: true, value: (r) => r.balance, render: (r) => amountIn(r.currency, r.balance, 0) },
    { key: 'balinr', label: 'Balance (₹)', num: true, value: (r) => Math.round(r.balance_inr), render: (r) => <b>{inr(r.balance_inr)}</b> },
    { key: 'booking', label: 'Booking', value: (r) => r.booking_ref ?? '' },
  ]
  return <FinTable title={title} subtitle={subtitle} rows={rows} cols={cols} initialSort={{ col: today ? 'late' : 'date', desc: true }} onRow={onRow} empty="No invoices for this choice."
    total={withTotal ? { no: 'Total', balinr: inr(rows.reduce((s, r) => s + r.balance_inr, 0)) } : undefined} />
}

/* ── Payables / creditors ────────────────────────────────────────────────────── */

function ApTable({ title, rows, today, onRow, total, subtitle, balance = true }: { title: string; rows: ApDoc[]; today?: string; onRow: (r: ApDoc) => void; total?: Record<string, string | number>; subtitle?: string[]; balance?: boolean }) {
  const cols: FinCol<ApDoc>[] = [
    { key: 'no', label: 'Bill', value: (r) => r.number, render: (r) => <span className="font-medium text-text">{r.number}</span> },
    { key: 'vendor', label: 'Vendor', value: (r) => r.vendor },
    { key: 'date', label: 'Bill date', value: (r) => r.doc_date ?? '' },
    { key: 'due', label: 'Due', value: (r) => r.due_date ?? '' },
    ...(today ? [{ key: 'late', label: 'Days late', num: true, value: (r: ApDoc) => Math.max(0, daysLate(r.due_date, r.doc_date, today)) }] : []),
    { key: 'status', label: 'Status', value: (r) => r.status, render: (r) => <StatusPill s={r.status} /> },
    { key: 'cur', label: 'Currency', value: (r) => r.currency },
    { key: 'total', label: 'Bill total', num: true, value: (r) => r.total, render: (r) => amountIn(r.currency, r.total, 0) },
    ...(balance ? [{ key: 'balinr', label: 'Balance (₹)', num: true, value: (r: ApDoc) => Math.round(r.balance_inr), render: (r: ApDoc) => <b>{inr(r.balance_inr)}</b> }] : []),
    { key: 'ref', label: 'Reference', value: (r) => r.reference },
    { key: 'booking', label: 'Booking', value: (r) => r.booking_ref ?? '' },
  ]
  return <FinTable title={title} subtitle={subtitle} rows={rows} cols={cols} initialSort={{ col: today ? 'late' : 'date', desc: true }} onRow={onRow} empty="No bills for this choice." total={total} />
}

export function StaffPayables() {
  const f = useFinanceFilters()
  const nav = useNavigate()
  const lp = useListParams()
  const open = useOpenDoc()
  const [q, setQ] = useState('')
  const feed = useFeed(() => staffAp('open', ALL_FROM, ALL_TO), [])
  const view = lp.view === 'bill' ? 'bill' : 'vendor'
  return (
    <div className="space-y-4" data-testid="finance-staff-payables">
      <FeedView feed={feed}>
        {(rows) => {
          const list = rows.filter((r) => (!lp.party || r.vendor === lp.party) && inAge(daysLate(r.due_date, r.doc_date, f.today), lp.age) && matches(q, r.number, r.vendor, r.reference, r.booking_ref))
          const age = ageing(rows.filter((r) => !lp.party || r.vendor === lp.party), (r) => ({ due: r.due_date, date: r.doc_date, inr: r.balance_inr }), f.today)
          const parties = byParty(list, (r) => ({ party: r.vendor, due: r.due_date, date: r.doc_date, inr: r.balance_inr }), f.today)
          const weeks = dueByWeek(rows, (r) => ({ due: r.due_date, date: r.doc_date, inr: r.balance_inr }), f.today, 4)
          const total = list.reduce((s, r) => s + r.balance_inr, 0)
          return (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <KpiCard label="We owe" color={VIZ[1]} value={inrShort(total)} sub={`${list.length} bills, ${parties.length} vendors`} />
                <KpiCard label="Overdue" color={VIZ[7]} tone="bad" value={inrShort(age.slice(1).reduce((s, x) => s + x.inr, 0))} sub="Click to show only overdue" onOpen={() => lp.set('age', lp.age === 'overdue' ? null : 'overdue')} />
                <KpiCard label="Due this week" color={VIZ[4]} value={inrShort(weeks[1].inr)} sub={`${weeks[1].count} bills, see the calendar`} onOpen={() => nav({ pathname: '/finance/reports/payments-due', search: f.qs })} />
              </div>
              <Panel title="Ageing" right={<span className="text-[11px] text-text-muted">Click a part to filter</span>}><AgeStrip data={age} active={lp.age} onPick={(b) => lp.set('age', b)} /></Panel>
              <div className="flex flex-wrap items-center gap-2">
                <Seg value={view} options={[['vendor', 'By vendor'], ['bill', 'By bill']]} onChange={(v) => lp.set('view', v === 'vendor' ? null : v)} />
                <SearchBox value={q} onChange={setQ} placeholder="Search bill, vendor, reference" />
                {lp.party && <Chip onClear={() => lp.set('party', null)}>{lp.party}</Chip>}
                {lp.age && <Chip onClear={() => lp.set('age', null)}>{lp.age === 'overdue' ? 'Overdue' : lp.age}</Chip>}
              </div>
              {view === 'vendor'
                ? <FinTable title="Creditors" subtitle={['Open now, in ₹', 'Zoho bills']} rows={parties} initialSort={{ col: 'total', desc: true }} empty="Nothing is owed for this choice."
                    total={{ party: 'Total', n: parties.reduce((s, p) => s + p.count, 0), total: inr(total), ...Object.fromEntries(AGE_BUCKETS.map((_, i) => [`b${i}`, inr(parties.reduce((s, p) => s + p.byBucket[i], 0))])) }}
                    onRow={(p) => { lp.set('party', p.party); lp.set('view', 'bill') }} cols={partyCols('Vendor', (p) => lp.set('party', p))} />
                : <ApTable title="Open bills" rows={list} today={f.today} onRow={(r) => open({ kind: 'bill', doc_id: r.doc_id, booking_ref: r.booking_ref })} total={{ no: 'Total', balinr: inr(total) }} />}
            </>
          )
        }}
      </FeedView>
    </div>
  )
}

/* ── Sales register ──────────────────────────────────────────────────────────── */

export function SalesRegister() {
  const f = useFinanceFilters()
  const nav = useNavigate()
  const a = useFinanceAccess()
  const open = useOpenDoc()
  const lp = useListParams()
  const [q, setQ] = useState('')
  const [src, setSrc] = useState<'all' | 'erp' | 'zoho'>('all')
  const feed = useFeed(() => staffAr('period', f.query.from, f.query.to), [f.query.from, f.query.to])
  const view = (lp.view === 'customer' || lp.view === 'month' ? lp.view : 'doc') as 'doc' | 'customer' | 'month'
  return (
    <div className="space-y-4" data-testid="finance-sales-register">
      <FeedView feed={feed}>
        {(rows) => {
          const list = rows.filter((r) => (src === 'all' || r.src === src) && (!lp.party || r.party === lp.party) && matches(q, r.number, r.party, r.booking_ref))
          const tot = registerTotals(list, (r) => r.total_inr, a.full)
          const open$ = list.reduce((s, r) => s + r.balance_inr, 0)
          const byCustomer = [...list.reduce((m, r) => { const x = m.get(r.party) ?? { party: r.party, n: 0, inr: 0, open: 0 }; x.n++; x.inr += r.total_inr; x.open += r.balance_inr; return m.set(r.party, x) }, new Map<string, { party: string; n: number; inr: number; open: number }>()).values()]
          const months = perMonth(list, (r) => ({ date: r.doc_date, inr: r.total_inr }), monthsBetween(f.query.from, f.query.to), a.full)
          return (
            <>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <KpiCard label="Documents" color={VIZ[5]} value={list.length} sub={`${list.filter((r) => r.src === 'erp').length} from the ERP, ${list.filter((r) => r.src === 'zoho').length} from Zoho`} />
                {tot != null && <KpiCard label="Sales total (Admin)" color={VIZ[2]} value={inrShort(tot)} sub="Before payments; credit notes taken off" />}
                <KpiCard label="Customers billed" color={VIZ[0]} value={byCustomer.length} sub="Click By customer to see them" onOpen={() => lp.set('view', 'customer')} />
                <KpiCard label="Still unpaid from these" color={VIZ[7]} value={inrShort(open$)} sub="Open now, opens Receivables" onOpen={() => nav({ pathname: '/finance/receivables', search: f.qs })} />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Seg value={view} options={[['doc', 'By document'], ['customer', 'By customer'], ['month', 'By month']]} onChange={(v) => lp.set('view', v === 'doc' ? null : v)} />
                <Seg value={src} options={[['all', 'All'], ['erp', 'ERP'], ['zoho', 'Zoho']]} onChange={setSrc} />
                <SearchBox value={q} onChange={setQ} placeholder="Search number, customer, booking" />
                {lp.party && <Chip onClear={() => lp.set('party', null)}>{lp.party}</Chip>}
              </div>
              {view === 'doc' && <FinTable title="Sales register" subtitle={[f.label]} rows={list} initialSort={{ col: 'date', desc: true }}
                onRow={(r) => open({ src: r.src, kind: 'invoice', doc_id: r.doc_id, booking_ref: r.booking_ref })}
                total={tot != null ? { no: 'Total', inr: inr(tot) } : undefined}
                cols={[
                  { key: 'no', label: 'Number', value: (r) => r.number, render: (r) => <span className="font-medium text-text">{r.number}</span> },
                  { key: 'src', label: 'From', value: (r) => (r.src === 'erp' ? 'ERP' : 'Zoho') },
                  { key: 'kind', label: 'Kind', value: (r) => r.doc_kind },
                  { key: 'party', label: 'Customer', value: (r) => r.party },
                  { key: 'date', label: 'Date', value: (r) => r.doc_date ?? '' },
                  { key: 'due', label: 'Due', value: (r) => r.due_date ?? '' },
                  { key: 'cur', label: 'Currency', value: (r) => r.currency },
                  { key: 'sub', label: 'Before tax', num: true, value: (r) => r.sub_total ?? '', render: (r) => (r.sub_total == null ? '' : amountIn(r.currency, r.sub_total, 0)) },
                  { key: 'tax', label: 'Tax', num: true, value: (r) => r.tax_total ?? '', render: (r) => (r.tax_total == null ? '' : amountIn(r.currency, r.tax_total, 0)) },
                  { key: 'total', label: 'Total', num: true, value: (r) => r.total, render: (r) => amountIn(r.currency, r.total, 0) },
                  { key: 'inr', label: 'Total (₹)', num: true, value: (r) => Math.round(r.total_inr), render: (r) => inr(r.total_inr) },
                  { key: 'status', label: 'Status', value: (r) => r.status, render: (r) => <StatusPill s={r.status} /> },
                  { key: 'booking', label: 'Booking', value: (r) => r.booking_ref ?? '' },
                ]} />}
              {view === 'customer' && <FinTable title="Sales register by customer" subtitle={[f.label]} rows={byCustomer} initialSort={{ col: a.full ? 'inr' : 'n', desc: true }}
                onRow={(r) => { lp.set('party', r.party); lp.set('view', null) }}
                total={a.full ? { party: 'Total', inr: inr(byCustomer.reduce((s, r) => s + r.inr, 0)) } : undefined}
                cols={[
                  { key: 'party', label: 'Customer', value: (r) => r.party, render: (r) => <span className="font-medium text-text">{r.party}</span> },
                  { key: 'n', label: 'Documents', num: true, value: (r) => r.n },
                  ...(a.full ? [{ key: 'inr', label: 'Sales (₹, Admin)', num: true, value: (r: { inr: number }) => Math.round(r.inr), render: (r: { inr: number }) => inr(r.inr) }] : []),
                  { key: 'open', label: 'Still unpaid (₹)', num: true, value: (r) => Math.round(r.open), render: (r) => inr(r.open) },
                ]} />}
              {view === 'month' && <Panel title={a.full ? 'Sales by month (₹)' : 'Documents by month'}>
                <Bars height={220} x="label" data={months.map((m) => ({ label: monthShort(m.month), v: a.full ? m.inr : m.count }))} series={[{ key: 'v', label: a.full ? 'Sales (₹)' : 'Documents', color: VIZ[5] }]} />
              </Panel>}
              {!a.full && <RuleNote>Totals of sales are for an Admin. Each document still shows its own amount.</RuleNote>}
            </>
          )
        }}
      </FeedView>
    </div>
  )
}

/* ── Purchase register ───────────────────────────────────────────────────────── */

export function PurchaseRegister() {
  const f = useFinanceFilters()
  const nav = useNavigate()
  const a = useFinanceAccess()
  const open = useOpenDoc()
  const lp = useListParams()
  const [q, setQ] = useState('')
  const feed = useFeed(() => staffAp('period', f.query.from, f.query.to), [f.query.from, f.query.to])
  const view = (lp.view === 'vendor' || lp.view === 'month' ? lp.view : 'doc') as 'doc' | 'vendor' | 'month'
  return (
    <div className="space-y-4" data-testid="finance-purchase-register">
      <FeedView feed={feed}>
        {(rows) => {
          const list = rows.filter((r) => (!lp.party || r.vendor === lp.party) && matches(q, r.number, r.vendor, r.reference, r.booking_ref))
          const tot = registerTotals(list, (r) => r.total_inr, a.full)
          const byVendor = [...list.reduce((m, r) => { const x = m.get(r.vendor) ?? { vendor: r.vendor, n: 0, inr: 0, open: 0 }; x.n++; x.inr += r.total_inr; x.open += r.balance_inr; return m.set(r.vendor, x) }, new Map<string, { vendor: string; n: number; inr: number; open: number }>()).values()]
          const months = perMonth(list, (r) => ({ date: r.doc_date, inr: r.total_inr }), monthsBetween(f.query.from, f.query.to), a.full)
          return (
            <>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <KpiCard label="Bills" color={VIZ[6]} value={list.length} sub="Zoho bills dated in the period" />
                {tot != null && <KpiCard label="Purchases total (Admin)" color={VIZ[2]} value={inrShort(tot)} sub="Bill totals, tax included" />}
                <KpiCard label="Vendors" color={VIZ[1]} value={byVendor.length} sub="Click By vendor to see them" onOpen={() => lp.set('view', 'vendor')} />
                <KpiCard label="Still unpaid from these" color={VIZ[7]} value={inrShort(list.reduce((s, r) => s + r.balance_inr, 0))} sub="Open now, opens Payables" onOpen={() => nav({ pathname: '/finance/payables', search: f.qs })} />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Seg value={view} options={[['doc', 'By bill'], ['vendor', 'By vendor'], ['month', 'By month']]} onChange={(v) => lp.set('view', v === 'doc' ? null : v)} />
                <SearchBox value={q} onChange={setQ} placeholder="Search bill, vendor, reference" />
                {lp.party && <Chip onClear={() => lp.set('party', null)}>{lp.party}</Chip>}
              </div>
              {view === 'doc' && <ApTable title="Purchase register" subtitle={[f.label, 'Zoho bills']} rows={list} onRow={(r) => open({ kind: 'bill', doc_id: r.doc_id, booking_ref: r.booking_ref })} balance={false}
                total={tot != null ? { no: 'Total', total: inr(tot) } : undefined} />}
              {view === 'vendor' && <FinTable title="Purchase register by vendor" subtitle={[f.label]} rows={byVendor} initialSort={{ col: a.full ? 'inr' : 'n', desc: true }}
                onRow={(r) => { lp.set('party', r.vendor); lp.set('view', null) }}
                total={a.full ? { vendor: 'Total', inr: inr(byVendor.reduce((s, r) => s + r.inr, 0)) } : undefined}
                cols={[
                  { key: 'vendor', label: 'Vendor', value: (r) => r.vendor, render: (r) => <span className="font-medium text-text">{r.vendor}</span> },
                  { key: 'n', label: 'Bills', num: true, value: (r) => r.n },
                  ...(a.full ? [{ key: 'inr', label: 'Purchases (₹, Admin)', num: true, value: (r: { inr: number }) => Math.round(r.inr), render: (r: { inr: number }) => inr(r.inr) }] : []),
                  { key: 'open', label: 'Still unpaid (₹)', num: true, value: (r) => Math.round(r.open), render: (r) => inr(r.open) },
                ]} />}
              {view === 'month' && <Panel title={a.full ? 'Purchases by month (₹)' : 'Bills by month'}>
                <Bars height={220} x="label" data={months.map((m) => ({ label: monthShort(m.month), v: a.full ? m.inr : m.count }))} series={[{ key: 'v', label: a.full ? 'Purchases (₹)' : 'Bills', color: VIZ[6] }]} />
              </Panel>}
              {!a.full && <RuleNote>Totals of purchases are for an Admin. Each bill still shows its own amount.</RuleNote>}
            </>
          )
        }}
      </FeedView>
    </div>
  )
}

/* ── Reports (RKS) ───────────────────────────────────────────────────────────── */


function PartyAgeingReport({ kind }: { kind: 'ar' | 'ap' }) {
  const f = useFinanceFilters()
  const nav = useNavigate()
  const feed = useFeed<(ArDoc | ApDoc)[]>(() => (kind === 'ar' ? staffAr('open', ALL_FROM, ALL_TO) : staffAp('open', ALL_FROM, ALL_TO)), [kind])
  const name = (r: ArDoc | ApDoc) => ('party' in r ? r.party : r.vendor)
  return (
    <FeedView feed={feed}>
      {(rows) => {
        const parties = byParty(rows, (r) => ({ party: name(r), due: r.due_date, date: r.doc_date, inr: r.balance_inr }), f.today)
        const total = parties.reduce((s, p) => s + p.inr, 0)
        const page = kind === 'ar' ? '/finance/receivables' : '/finance/payables'
        return (
          <div className="space-y-3">
            <Panel title="By age"><AgeStrip data={ageing(rows, (r) => ({ due: r.due_date, date: r.doc_date, inr: r.balance_inr }), f.today)} onPick={(b) => nav({ pathname: page, search: b ? `age=${encodeURIComponent(b)}` : '' })} /></Panel>
            <FinTable title={kind === 'ar' ? 'Receivables ageing' : 'Payables ageing'} subtitle={[`Open on ${f.today}`, 'Amounts in ₹']} rows={parties} initialSort={{ col: 'total', desc: true }}
              total={{ party: 'Total', n: parties.reduce((s, p) => s + p.count, 0), total: inr(total), ...Object.fromEntries(AGE_BUCKETS.map((_, i) => [`b${i}`, inr(parties.reduce((s, p) => s + p.byBucket[i], 0))])) }}
              onRow={(p) => nav({ pathname: page, search: `party=${encodeURIComponent(p.party)}&view=${kind === 'ar' ? 'invoice' : 'bill'}` })}
              cols={partyCols(kind === 'ar' ? 'Customer' : 'Vendor', (p) => nav({ pathname: page, search: `party=${encodeURIComponent(p)}&view=${kind === 'ar' ? 'invoice' : 'bill'}` }))} />
          </div>
        )
      }}
    </FeedView>
  )
}

function BalancesReport({ kind }: { kind: 'ar' | 'ap' }) {
  const f = useFinanceFilters()
  const nav = useNavigate()
  const feed = useFeed<(ArDoc | ApDoc)[]>(() => (kind === 'ar' ? staffAr('open', ALL_FROM, ALL_TO) : staffAp('open', ALL_FROM, ALL_TO)), [kind])
  const name = (r: ArDoc | ApDoc) => ('party' in r ? r.party : r.vendor)
  const page = kind === 'ar' ? '/finance/receivables' : '/finance/payables'
  return (
    <FeedView feed={feed}>
      {(rows) => {
        const parties = byParty(rows, (r) => ({ party: name(r), due: r.due_date, date: r.doc_date, inr: r.balance_inr }), f.today)
        return (
          <div className="space-y-3">
            <Panel title={kind === 'ar' ? 'Biggest balances' : 'Biggest balances owed'}>
              <RankBars unit="" color={kind === 'ar' ? VIZ[0] : VIZ[1]} limit={12} onPick={(p) => nav({ pathname: page, search: `party=${encodeURIComponent(p)}&view=${kind === 'ar' ? 'invoice' : 'bill'}` })}
                items={parties.map((p) => ({ label: p.party, value: Math.round(p.inr), sub: `${p.count} open, ${p.overdueInr > 0 ? inrShort(p.overdueInr) + ' overdue' : 'none overdue'}` }))} />
            </Panel>
            <FinTable title={kind === 'ar' ? 'Debtors' : 'Creditors'} subtitle={[`Open on ${f.today}`, 'Amounts in ₹']} rows={parties} initialSort={{ col: 'total', desc: true }}
              total={{ party: 'Total', n: parties.reduce((s, p) => s + p.count, 0), total: inr(parties.reduce((s, p) => s + p.inr, 0)), over: inr(parties.reduce((s, p) => s + p.overdueInr, 0)) }}
              onRow={(p) => nav({ pathname: page, search: `party=${encodeURIComponent(p.party)}&view=${kind === 'ar' ? 'invoice' : 'bill'}` })}
              cols={[
                { key: 'party', label: kind === 'ar' ? 'Customer' : 'Vendor', value: (r) => r.party, render: (r) => <span className="font-medium text-text">{r.party}</span> },
                { key: 'n', label: 'Open', num: true, value: (r) => r.count },
                { key: 'total', label: 'Balance (₹)', num: true, value: (r) => Math.round(r.inr), render: (r) => <b>{inr(r.inr)}</b> },
                { key: 'over', label: 'Overdue (₹)', num: true, value: (r) => Math.round(r.overdueInr), render: (r) => (r.overdueInr ? <span className="text-danger">{inr(r.overdueInr)}</span> : '—') },
                { key: 'late', label: 'Oldest, days late', num: true, value: (r) => Math.max(0, r.oldestLate) },
                { key: 'next', label: 'Next due', value: (r) => r.nextDue ?? '' },
              ]} />
          </div>
        )
      }}
    </FeedView>
  )
}

function PaymentsReceivedReport() {
  const f = useFinanceFilters()
  const nav = useNavigate()
  const feed = useFeed(() => staffReceipts(f.query.from, f.query.to), [f.query.from, f.query.to])
  return (
    <FeedView feed={feed}>
      {(rows) => {
        const split = splitOf(rows, (r) => ({ currency: r.currency, amount: r.amount }))
        const tds = splitOf(rows, (r) => ({ currency: r.currency, amount: r.tds }))
        return (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <KpiCard label="Collected" color={VIZ[2]} tone="good" value={splitLabel(split)} sub={`${rows.length} payments`} />
              <KpiCard label="TDS cut by customers" color={VIZ[4]} value={splitLabel(tds)} sub="Opens the TDS report" onOpen={() => nav({ pathname: '/finance/reports/tds-deducted', search: f.qs })} />
              <KpiCard label="Customers who paid" color={VIZ[0]} value={new Set(rows.map((r) => r.party)).size} sub="Opens collection speed" onOpen={() => nav({ pathname: '/finance/reports/collection-speed', search: f.qs })} />
            </div>
            <FinTable title="Payments received" subtitle={[f.label]} rows={rows} initialSort={{ col: 'on', desc: true }}
              onRow={(r) => r.booking_ref && nav(`/freight/${encodeURIComponent(r.booking_ref)}?tab=invoicing`)}
              total={{ on: 'Total', amount: splitLabel(split), tds: splitLabel(tds) }}
              cols={[
                { key: 'on', label: 'Received on', value: (r) => r.received_on },
                { key: 'inv', label: 'Invoice', value: (r) => r.invoice_no, render: (r) => <span className="font-medium text-text">{r.invoice_no}</span> },
                { key: 'party', label: 'Customer', value: (r) => r.party },
                { key: 'cur', label: 'Currency', value: (r) => r.currency },
                { key: 'amount', label: 'Amount', num: true, value: (r) => r.amount, render: (r) => amountIn(r.currency, r.amount, 0) },
                { key: 'tds', label: 'TDS', num: true, value: (r) => r.tds, render: (r) => (r.tds ? amountIn(r.currency, r.tds, 0) : '—') },
                { key: 'mode', label: 'Mode', value: (r) => r.mode },
                { key: 'ref', label: 'UTR / reference', value: (r) => r.reference },
                { key: 'days', label: 'Days to collect', num: true, value: (r) => r.days_to_collect ?? '' },
                { key: 'booking', label: 'Booking', value: (r) => r.booking_ref ?? '' },
              ]} />
          </div>
        )
      }}
    </FeedView>
  )
}

function CollectionSpeedReport() {
  const f = useFinanceFilters()
  const nav = useNavigate()
  const feed = useFeed(() => staffReceipts(f.query.from, f.query.to), [f.query.from, f.query.to])
  return (
    <FeedView feed={feed}>
      {(rows) => {
        const list = collectionSpeed(rows, (r) => (r.currency === 'INR' ? r.amount : 0))
        return (
          <div className="space-y-3">
            <Panel title="Slowest payers first (average days)">
              <RankBars unit="days" color={VIZ[7]} limit={12} items={list.map((p) => ({ label: p.party, value: p.avgDays, sub: `slowest ${p.slowest} days` }))}
                onPick={(p) => nav({ pathname: '/finance/receivables', search: `party=${encodeURIComponent(p)}&view=invoice` })} />
            </Panel>
            <FinTable title="Collection speed" subtitle={[f.label]} rows={list} initialSort={{ col: 'avg', desc: true }}
              onRow={(p) => nav({ pathname: '/finance/receivables', search: `party=${encodeURIComponent(p.party)}&view=invoice` })}
              cols={[
                { key: 'party', label: 'Customer', value: (r) => r.party, render: (r) => <span className="font-medium text-text">{r.party}</span> },
                { key: 'n', label: 'Payments', num: true, value: (r) => r.receipts },
                { key: 'avg', label: 'Average days', num: true, value: (r) => r.avgDays, render: (r) => <span className={r.avgDays > 60 ? 'text-danger' : r.avgDays <= 30 ? 'text-success' : ''}>{r.avgDays}</span> },
                { key: 'slow', label: 'Slowest', num: true, value: (r) => r.slowest },
                { key: 'inr', label: 'Collected (₹ payments)', num: true, value: (r) => Math.round(r.collectedInr), render: (r) => inr(r.collectedInr) },
              ]} />
          </div>
        )
      }}
    </FeedView>
  )
}

function PaymentsDueReport() {
  const f = useFinanceFilters()
  const nav = useNavigate()
  const [pick, setPick] = useState<number | null>(null)
  const feed = useFeed(() => staffAp('open', ALL_FROM, ALL_TO), [])
  return (
    <FeedView feed={feed}>
      {(rows) => {
        const weeks = dueByWeek(rows, (r) => ({ due: r.due_date, date: r.doc_date, inr: r.balance_inr }), f.today, 8)
        const max = Math.max(1, ...weeks.map((w) => w.inr))
        const list = pick == null ? rows : rows.filter((r) => { const d = r.due_date ?? r.doc_date ?? f.today; return d >= weeks[pick].from && d <= weeks[pick].to })
        return (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5 xl:grid-cols-10">
              {weeks.map((w, i) => (
                <button key={w.label} type="button" onClick={() => setPick(pick === i ? null : i)} aria-pressed={pick === i}
                  className={`flex flex-col rounded-card border px-3 py-2 text-left transition-colors ${pick === i ? 'border-accent bg-accent-tint' : 'border-border bg-surface hover:border-accent'}`}>
                  <span className={`text-[11px] font-semibold uppercase tracking-wide ${i === 0 ? 'text-danger' : 'text-text-muted'}`}>{w.label}</span>
                  <span className="mt-1 font-mono text-[15px] font-semibold text-text">{inrShort(w.inr)}</span>
                  <span className="text-[11px] text-text-muted">{w.count} bills</span>
                  <span className="mt-1.5 h-1.5 w-full rounded bg-surface-head"><span className="block h-1.5 rounded" style={{ width: `${(w.inr / max) * 100}%`, background: i === 0 ? 'var(--viz-8)' : 'var(--viz-2)' }} /></span>
                </button>
              ))}
            </div>
            <ApTable title={pick == null ? 'Open bills by due date' : `Bills due: ${weeks[pick].label}`} subtitle={[`Open on ${f.today}`]} rows={list} today={f.today}
              onRow={(r) => (r.booking_ref ? nav(`/freight/${encodeURIComponent(r.booking_ref)}`) : window.open(zohoDocUrl('bill', r.doc_id), '_blank', 'noopener'))}
              total={{ no: 'Total', balinr: inr(list.reduce((s, r) => s + r.balance_inr, 0)) }} />
          </div>
        )
      }}
    </FeedView>
  )
}

function TdsDeductedReport() {
  const f = useFinanceFilters()
  const nav = useNavigate()
  const feed = useFeed(() => staffReceipts(f.query.from, f.query.to), [f.query.from, f.query.to])
  return (
    <FeedView feed={feed}>
      {(rows) => {
        const cut = rows.filter((r) => r.tds > 0)
        const by = [...cut.reduce((m, r) => { const k = `${r.party}|${fyQuarter(r.received_on)}`; const x = m.get(k) ?? { party: r.party, quarter: fyQuarter(r.received_on), n: 0, tds: {} as Record<string, number> }; x.n++; x.tds[r.currency] = (x.tds[r.currency] ?? 0) + r.tds; return m.set(k, x) }, new Map<string, { party: string; quarter: string; n: number; tds: Record<string, number> }>()).values()]
        return (
          <div className="space-y-3">
            <RuleNote>TDS customers deducted when they paid, as recorded on each receipt. Form 16A tracking is on the Taxes page.</RuleNote>
            <FinTable title="TDS deducted by customers" subtitle={[f.label]} rows={by} initialSort={{ col: 'q', desc: true }}
              onRow={() => nav({ pathname: '/finance/reports/payments-received', search: f.qs })}
              total={{ party: 'Total', tds: splitLabel(splitOf(cut, (r) => ({ currency: r.currency, amount: r.tds }))) }}
              cols={[
                { key: 'party', label: 'Customer', value: (r) => r.party, render: (r) => <span className="font-medium text-text">{r.party}</span> },
                { key: 'q', label: 'Quarter', value: (r) => r.quarter },
                { key: 'n', label: 'Payments with TDS', num: true, value: (r) => r.n },
                { key: 'tds', label: 'TDS', num: true, value: (r) => Object.values(r.tds).reduce((s, v) => s + v, 0), render: (r) => splitLabel(r.tds) },
              ]} />
          </div>
        )
      }}
    </FeedView>
  )
}

/** The body for each report key above. The two register reports reuse the pages, already set to a view. */
export const STAFF_REPORT_BODY: Record<string, () => ReactNode> = {
  'sales-register': () => <SalesRegister />,
  'sales-by-customer': () => <ForceView v="customer"><SalesRegister /></ForceView>,
  'sales-by-month': () => <ForceView v="month"><SalesRegister /></ForceView>,
  'purchase-register': () => <PurchaseRegister />,
  'purchases-by-vendor': () => <ForceView v="vendor"><PurchaseRegister /></ForceView>,
  'receivables-ageing': () => <PartyAgeingReport kind="ar" />,
  debtors: () => <BalancesReport kind="ar" />,
  'payments-received': () => <PaymentsReceivedReport />,
  'collection-speed': () => <CollectionSpeedReport />,
  'payables-ageing': () => <PartyAgeingReport kind="ap" />,
  creditors: () => <BalancesReport kind="ap" />,
  'payments-due': () => <PaymentsDueReport />,
  'tds-deducted': () => <TdsDeductedReport />,
}

/** Sets ?view= once when a report opens a register in a set view (the person can still switch). */
function ForceView({ v, children }: { v: string; children: ReactNode }) {
  const [params, setParams] = useSearchParams()
  const set = !params.get('view')
  useEffect(() => { if (set) { const n = new URLSearchParams(params); n.set('view', v); setParams(n, { replace: true }) } }, [set]) // eslint-disable-line react-hooks/exhaustive-deps
  return set ? null : <>{children}</>
}
