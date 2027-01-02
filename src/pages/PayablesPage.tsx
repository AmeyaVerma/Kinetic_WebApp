import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { BackLink } from '../components/ui/BackLink'
import { PageHeader } from '../components/ui/PageHeader'
import { Card } from '../components/ui/Card'
import { FilterChips } from '../components/ui/FilterChips'
import { EmptyState } from '../components/ui/EmptyState'
import { ReadFailed } from '../components/ui/ReadFailed'
import { Pill } from '../components/ui/Pill'
import { Button } from '../components/ui/Button'
import { TextInput } from '../components/ui/Field'
import { supabase } from '../lib/supabaseClient'
import { fmtDate, istDay } from '../lib/dates'
import { useAccess } from '../lib/access'
import { useTicksOn } from '../lib/company'
import { useBackState } from '../lib/backState'

/**
 * F4 Payables: approved purchase invoices with a balance, grouped overdue / due this week / due later. Admin and Accounts only;
 * test bookings are left out by the server (payables_list). Same list look as U1: filter chips, a table, cards on a phone.
 */
interface Row {
  id: string; pi_no: string; vendor_name: string | null; vendor_invoice_no: string | null; booking_ref: string; ff_shipment_id: string | null; booking_id?: string | null
  due_date: string | null; amount_inr: number | string; paid_inr: number | string; balance: number | string; status: string
}
const CHIPS = ['All', 'Overdue', 'Due this week', 'Due later'] as const
type Chip = (typeof CHIPS)[number]
const n = (v: unknown) => Number(v ?? 0)
const inr = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 2 })
const today = () => istDay(new Date())
const plusDays = (d: number) => istDay(new Date(Date.now() + d * 86400000))

function groupOf(r: Row): Exclude<Chip, 'All'> {
  const due = r.due_date
  if (due && due < today()) return 'Overdue'
  if (due && due <= plusDays(7)) return 'Due this week'
  return 'Due later'
}

/** #101: on RKS this renders as the Payables tab of Invoicing (embedded: no own heading or back link). */
export function PayablesPage({ embedded = false }: { embedded?: boolean } = {}) {
  const access = useAccess()
  const rksPay = useTicksOn() // KP6: ticks decide for Kinetic too
  const mayPay = rksPay ? access.can('acc.payables.pay.use') : true
  const [rows, setRows] = useState<Row[]>([])
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState(false)
  const [chip, setChip] = useBackState<Chip>('payables.chip', 'All')
  const [q, setQ] = useBackState('payables.q', '')
  const [pay, setPay] = useState<{ id: string; amount: string; utr: string; on: string } | null>(null)
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => {
    // K9b: Kinetic NVOCC bookings have their own list; RKS has none, so it adds nothing there.
    const [{ data, error }, nv] = await Promise.all([supabase.rpc('payables_list'), supabase.rpc('payables_list_nvocc')])
    // one of the two not read: a list without it would say there is less to pay, so what was read before stays
    const bad = !!error || (!!nv.error && nv.error.code !== 'PGRST202')
    setErr(bad); setLoading(false)
    if (bad) return
    setRows([...((data as Row[] | null) ?? []), ...((nv.data as Row[] | null) ?? [])])
  }, [])
  useEffect(() => { void load() }, [load])

  const counts = useMemo(() => {
    const c: Partial<Record<Chip, number>> = { All: rows.length, Overdue: 0, 'Due this week': 0, 'Due later': 0 }
    for (const r of rows) c[groupOf(r)] = (c[groupOf(r)] ?? 0) + 1
    return c
  }, [rows])
  const shown = rows.filter((r) => (chip === 'All' || groupOf(r) === chip) && (!q.trim() || `${r.pi_no} ${r.vendor_name} ${r.vendor_invoice_no} ${r.booking_ref}`.toLowerCase().includes(q.trim().toLowerCase())))
  const total = shown.reduce((a, r) => a + n(r.balance), 0)

  if (!access.can('acc.payables.view')) return <EmptyState title="Payables" hint="Payables are for Admin and Accounts." />

  const submitPay = async () => {
    if (!pay) return
    const { error } = await supabase.rpc('record_purchase_payment', { p_bill: pay.id, p_amount_inr: Number(pay.amount), p_utr: pay.utr, p_paid_on: pay.on })
    setMsg(error ? error.message : 'Payment recorded.')
    if (!error) { setPay(null); await load() }
  }

  const payForm = (r: Row) => pay?.id === r.id && (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <TextInput type="number" placeholder="Amount" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} />
      <TextInput placeholder="UTR" value={pay.utr} onChange={(e) => setPay({ ...pay, utr: e.target.value })} />
      <TextInput type="date" value={pay.on} onChange={(e) => setPay({ ...pay, on: e.target.value })} />
      <Button size="sm" onClick={() => void submitPay()}>Save payment</Button>
      <Button size="sm" variant="ghost" onClick={() => setPay(null)}>Cancel</Button>
    </div>
  )
  const tone = (r: Row) => (groupOf(r) === 'Overdue' ? 'er' : groupOf(r) === 'Due this week' ? 'wa' : 'nu') as 'er' | 'wa' | 'nu'

  const sum = loading || (err && !rows.length) ? '' : `${rows.length} approved bill${rows.length === 1 ? '' : 's'} to pay · ₹${inr(rows.reduce((a, r) => a + n(r.balance), 0))} outstanding`

  return (
    <div className="space-y-4">
      {embedded
        ? <p className="text-sm text-muted">{sum}</p>
        : <PageHeader title="Payables" subtitle={sum} actions={<BackLink to="/accounts" className="rounded-btn border border-line px-3 py-1.5 text-xs font-medium text-ink hover:bg-hov">← Invoicing</BackLink>} />}
      <FilterChips options={CHIPS} value={chip} onChange={setChip} counts={counts} />
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search bill, vendor or booking" className="w-full max-w-sm rounded-input border border-line bg-card px-3 py-2 text-sm" />
      {err && (rows.length > 0 ? <ReadFailed old what="The bills" again={load} /> : <Card><ReadFailed what="The bills to pay" again={load} /></Card>)}
      {msg && <p className="text-xs text-mut">{msg}</p>}
      {loading || (err && !rows.length) ? null : shown.length === 0 ? <EmptyState title="Nothing to pay" hint="Approved purchase invoices with a balance show here." /> : (
        <>
          <Card className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead><tr className="border-b border-line text-[11px] font-semibold uppercase tracking-wide text-mut"><th className="px-4 py-2">Bill</th><th className="px-4 py-2">Vendor</th><th className="px-4 py-2">Booking</th><th className="px-4 py-2">Due</th><th className="px-4 py-2 text-right">Balance</th><th className="px-4 py-2" /></tr></thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id} className="border-b border-line align-top last:border-0 hover:bg-hov">
                    <td className="px-4 py-3 font-mono text-xs">{r.pi_no}{r.vendor_invoice_no ? <span className="block text-mut">{r.vendor_invoice_no}</span> : null}</td>
                    <td className="px-4 py-3">{r.vendor_name}</td>
                    <td className="px-4 py-3"><Link className="text-acc hover:underline" to={r.booking_id ? `/nvocc/${encodeURIComponent(r.booking_ref || r.booking_id)}` : `/freight/${r.ff_shipment_id}`}>{r.booking_ref}</Link></td>
                    <td className="px-4 py-3"><Pill tone={tone(r)}>{r.due_date ? fmtDate(r.due_date) : 'No due date'} · {groupOf(r)}</Pill></td>
                    <td className="px-4 py-3 text-right font-semibold">₹{inr(n(r.balance))}{n(r.paid_inr) > 0 ? <span className="block text-[11px] font-normal text-mut">of ₹{inr(n(r.amount_inr))}</span> : null}</td>
                    <td className="px-4 py-3 text-right">{!mayPay ? null : pay?.id === r.id ? payForm(r) : <Button size="sm" variant="secondary" onClick={() => setPay({ id: r.id, amount: String(n(r.balance)), utr: '', on: today() })}>Mark paid</Button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <div className="space-y-3 md:hidden">
            {shown.map((r) => (
              <Card key={r.id} className="p-4 text-sm">
                <div className="flex items-center justify-between"><span className="font-mono text-xs font-semibold">{r.pi_no}</span><Pill tone={tone(r)}>{groupOf(r)}</Pill></div>
                <p className="mt-1">{r.vendor_name} · <Link className="text-acc" to={r.booking_id ? `/nvocc/${encodeURIComponent(r.booking_ref || r.booking_id)}` : `/freight/${r.ff_shipment_id}`}>{r.booking_ref}</Link></p>
                <p className="text-xs text-mut">Due {r.due_date ? fmtDate(r.due_date) : 'not set'}</p>
                <p className="mt-1 font-semibold">₹{inr(n(r.balance))}</p>
                {!mayPay ? null : pay?.id === r.id ? payForm(r) : <Button size="sm" variant="secondary" className="mt-2" onClick={() => setPay({ id: r.id, amount: String(n(r.balance)), utr: '', on: today() })}>Mark paid</Button>}
              </Card>
            ))}
          </div>
          <p className="text-right text-xs text-mut">Shown total ₹{inr(total)}</p>
        </>
      )}
    </div>
  )
}
