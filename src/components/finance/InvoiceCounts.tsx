import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useAccess } from '../../lib/access'
import type { FfShipment } from '../../lib/types'
import { amountIn, todayIst, useIsAdmin } from './shared'

/**
 * Screen 17, the four count cards: unbilled, raised this month, overdue, waiting for Zoho.
 * Admin and Accounts (ticked) see the amount under each count; everyone else sees counts only.
 * Test records are never counted. Amounts are per currency, never added across currencies.
 */
interface Inv { id: string; type: string; doc_kind: string; status: string; invoice_date: string; due_date?: string | null; currency: string; grand_total: number | null; ff_shipment_id: string | null; zoho_invoice_id: string | null; locked_at?: string | null; is_test: boolean }

const byCur = (rows: { currency: string; v: number }[]) => {
  const o: Record<string, number> = {}
  for (const r of rows) o[r.currency] = (o[r.currency] ?? 0) + r.v
  return Object.entries(o).sort().map(([c, v]) => amountIn(c, v, 0)).join(' · ')
}

export function InvoiceCounts({ invoices, ffShipments }: { invoices: unknown[]; ffShipments: FfShipment[] }) {
  const admin = useIsAdmin()
  const access = useAccess()
  const money = admin || access.can('acc.amounts.view') || access.can('acc.ageing.view')
  const rows = invoices as Inv[]
  const [priced, setPriced] = useState<Map<string, { currency: string; v: number }[]>>(new Map())

  // Unbilled = booking has rates (sell) but no sales invoice yet. The rate lines are Admin / Accounts only; others get no rows and see the count of bookings instead.
  useEffect(() => {
    let live = true
    void Promise.resolve(supabase.from('ff_rate_lines').select('ff_shipment_id, currency, quantity, sell_rate').limit(5000)).then(({ data }) => {
      if (!live) return
      const m = new Map<string, { currency: string; v: number }[]>()
      for (const r of (data as { ff_shipment_id: string; currency: string; quantity: number; sell_rate: number }[]) ?? []) {
        const a = m.get(r.ff_shipment_id) ?? []
        a.push({ currency: r.currency, v: Number(r.quantity) * Number(r.sell_rate) })
        m.set(r.ff_shipment_id, a)
      }
      setPriced(m)
    })
    return () => { live = false }
  }, [])

  const c = useMemo(() => {
    const sales = rows.filter((r) => r.type === 'AR' && !r.is_test && !['Cancelled', 'Void'].includes(r.status))
    const invoiced = new Set(sales.map((r) => r.ff_shipment_id).filter(Boolean))
    const ym = todayIst().slice(0, 7)
    const raised = sales.filter((r) => r.invoice_date.startsWith(ym) && r.status !== 'Draft')
    const today = todayIst()
    const overdue = sales.filter((r) => r.status === 'Overdue' || (r.status !== 'Paid' && r.status !== 'Draft' && r.due_date && r.due_date < today))
    const waiting = sales.filter((r) => !r.zoho_invoice_id && !!r.locked_at)
    const unbilledShips = ffShipments.filter((f) => !f.isTest && !!f.dbId && !invoiced.has(f.dbId) && (priced.has(f.dbId as string) || !money))
    const unbilledAmt = unbilledShips.flatMap((f) => priced.get(f.dbId as string) ?? [])
    const cur = (r: Inv) => ({ currency: r.currency, v: Number(r.grand_total ?? 0) })
    return {
      unbilled: { n: unbilledShips.length, amt: byCur(unbilledAmt) },
      raised: { n: raised.length, amt: byCur(raised.map(cur)) },
      overdue: { n: overdue.length, amt: byCur(overdue.map(cur)) },
      waiting: { n: waiting.length, amt: byCur(waiting.map(cur)) },
    }
  }, [rows, ffShipments, priced, money])

  const Card = ({ label, n, amt, warn }: { label: string; n: number; amt: string; warn?: boolean }) => (
    <div className="rounded-card border border-line bg-surface px-4 py-3">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-mut">{label}</p>
      <p className={`mt-1 font-mono text-[22px] font-semibold ${warn && n > 0 ? 'text-er' : 'text-ink'}`}>{n}</p>
      <p className="mt-0.5 min-h-[16px] text-[12px] text-mut">{money ? amt || '—' : ''}</p>
    </div>
  )
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="invoice-counts">
      <Card label="Unbilled bookings" n={c.unbilled.n} amt={c.unbilled.amt} />
      <Card label="Raised this month" n={c.raised.n} amt={c.raised.amt} />
      <Card label="Overdue" n={c.overdue.n} amt={c.overdue.amt} warn />
      <Card label="Waiting for Zoho" n={c.waiting.n} amt={c.waiting.amt} />
    </div>
  )
}
