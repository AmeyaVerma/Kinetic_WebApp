import { istDay } from '../../lib/dates'
import { useCallback, useEffect, useState } from 'react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Badge } from '../ui/Badge'
import { TextInput, Select } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { ffBookingMoney } from '../../lib/ffBookingMoney'
import { VENDOR_BILL_TONE as TONE } from '../../lib/statusTone'
import { useAccess } from '../../lib/access'
import { useRksLook } from '../../lib/company'
import { useIsAdminView } from '../ui/AdminOnlyTag'
import { profitTone } from '../../lib/profitTone'

interface Line {
  id: string
  role: string
  vendor_name: string | null
  buy_amount: number | string | null
  billed_amount: number | string | null
  variance_flag: boolean | null
}
interface Bill {
  id: string
  vendor_line_id: string
  bill_no: string
  bill_date: string
  amount: number | string
  currency: string
  fx_rate: number | string
  amount_inr: number | string
  variance_pct: number | string | null
  status: 'Entered' | 'Matched' | 'Variance' | 'Rejected' | 'Paid'
}

const n = (v: unknown) => Number(v ?? 0)
const inr = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 2 })

/**
 * Vendor bills for one shipment (REQ-146, 155a, 078): a bill is entered against
 * a vendor line, matched to it, and a bill more than 10% off the buy rate waits
 * for an Admin or Approver. Estimated GP uses the buy rates; Actual GP exists
 * only once every priced line has a matched bill. Zoho stays the books.
 */
export function VendorBillsPanel({ shipmentDbId }: { shipmentDbId?: string }) {
  const access = useAccess()
  const rksBills = useRksLook()
  const mayEnter = rksBills ? access.can('rb.vendor_bills.use') : true
  // 1240: Estimated and Actual GP are Admin only; staff still see the buy lines and bills they enter
  const seesProfit = useIsAdminView()
  const mayMarkPaid = rksBills ? access.can('rb.vendor_bills.mark_paid.use') : true
  const [lines, setLines] = useState<Line[]>([])
  const [bills, setBills] = useState<Bill[]>([])
  const [sell, setSell] = useState(0)
  const [openLine, setOpenLine] = useState<string | null>(null)
  const [billNo, setBillNo] = useState('')
  const [billDate, setBillDate] = useState(istDay(new Date()))
  const [amount, setAmount] = useState('')
  const [currency, setCurrency] = useState('INR')
  const [fx, setFx] = useState('1')
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!shipmentDbId) return
    const [l, b, s] = await Promise.all([
      supabase.from('ff_vendor_lines').select('id, role, vendor_name, buy_amount, billed_amount, variance_flag').eq('ff_shipment_id', shipmentDbId),
      supabase.from('vendor_bills').select('*').eq('ff_shipment_id', shipmentDbId).not('vendor_line_id', 'is', null).order('created_at'),
      // sell is Admin-only in the database (0831): read through the Admin-only money function
      ffBookingMoney(shipmentDbId),
    ])
    setLines((l.data as Line[]) ?? [])
    setBills((b.data as Bill[]) ?? [])
    setSell(n(s?.sell_amount))
  }, [shipmentDbId])
  useEffect(() => {
    void load()
  }, [load])

  if (!shipmentDbId) return null

  const buy = lines.reduce((a, x) => a + n(x.buy_amount), 0)
  const priced = lines.filter((x) => n(x.buy_amount) > 0)
  const allBilled = priced.length > 0 && priced.every((x) => x.billed_amount !== null)
  const billed = lines.reduce((a, x) => a + (x.billed_amount !== null ? n(x.billed_amount) : n(x.buy_amount)), 0)

  const submit = async (lineId: string) => {
    setError('')
    setNote('')
    setBusy(true)
    const { error: err } = await supabase.rpc('enter_vendor_bill', {
      p_line: lineId, p_bill_no: billNo, p_bill_date: billDate, p_amount: Number(amount), p_currency: currency, p_fx: Number(fx) || 1,
    })
    setBusy(false)
    if (err) return setError(err.message)
    // M5 (Siddharth 184): on RKS a bill more than 10% off counts at once, flagged as a variance (0839)
    setNote(rksBills ? 'Bill recorded. A bill more than 10% off the buy rate counts at once and is flagged as a variance.' : 'Bill recorded. A bill more than 10% off the buy rate waits in Approvals before it counts.')
    setOpenLine(null)
    setBillNo('')
    setAmount('')
    await load()
  }

  const pay = async (id: string) => {
    setError('')
    const { error: err } = await supabase.rpc('mark_vendor_bill_paid', { p_bill: id })
    if (err) return setError(err.message)
    await load()
  }

  return (
    <Card className="space-y-3 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[15px] font-semibold">Vendor bills</h3>
        {seesProfit && <div className="flex flex-wrap gap-4 text-xs">
          <span>Estimated GP <span className={`font-mono font-semibold ${profitTone(sell - buy)}`}>{inr(sell - buy)}</span></span>
          <span>
            Actual GP{' '}
            {allBilled ? (
              <span className={`font-mono font-semibold ${profitTone(sell - billed)}`}>{inr(sell - billed)}</span>
            ) : (
              <span className="text-muted">pending: every priced line needs a matched bill</span>
            )}
          </span>
        </div>}
      </div>
      {lines.length === 0 && <p className="text-xs text-muted">No vendor lines on this shipment yet.</p>}
      {lines.map((l) => {
        const lb = bills.filter((b) => b.vendor_line_id === l.id && b.status !== 'Rejected')
        return (
          <div key={l.id} className="rounded-btn border border-line p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span>
                <span className="font-medium text-heading">{l.role}</span> · {l.vendor_name ?? '—'} · buy {inr(n(l.buy_amount))}
                {l.billed_amount !== null && <> · billed {inr(n(l.billed_amount))}{l.variance_flag ? (rksBills ? ' (variance)' : ' (approved variance)') : ''}</>}
              </span>
              {lb.length === 0 && mayEnter && (
                <Button size="sm" variant="ghost" onClick={() => setOpenLine(openLine === l.id ? null : l.id)}>Enter bill</Button>
              )}
            </div>
            {lb.map((b) => (
              <div key={b.id} className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted">
                <span className="font-mono">{b.bill_no}</span>
                <span>{b.currency} {inr(n(b.amount))}{b.currency !== 'INR' ? ` × ${n(b.fx_rate)} = ₹${inr(n(b.amount_inr))}` : ''}</span>
                {b.variance_pct !== null && <span>{n(b.variance_pct) > 0 ? '+' : ''}{n(b.variance_pct)}%</span>}
                <Badge tone={TONE[b.status]} label={b.status === 'Variance' ? 'Waiting for approval' : b.status} />
                {b.status === 'Matched' && mayMarkPaid && <Button size="sm" variant="ghost" onClick={() => void pay(b.id)}>Mark paid</Button>}
              </div>
            ))}
            {openLine === l.id && (
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
                <TextInput placeholder="Bill no." value={billNo} onChange={(e) => setBillNo(e.target.value)} />
                <TextInput type="date" value={billDate} onChange={(e) => setBillDate(e.target.value)} />
                <TextInput type="number" placeholder="Amount" value={amount} onChange={(e) => setAmount(e.target.value)} />
                <Select value={currency} onChange={(e) => { const c = e.target.value; setCurrency(c); if (c !== 'INR') void supabase.rpc('fx_rate_on', { p_currency: c, p_date: billDate }).then(({ data }) => { if (data) setFx(String(data)) }) }}>
                  <option>INR</option>
                  <option>USD</option>
                </Select>
                {currency !== 'INR' ? <TextInput type="number" placeholder="Rate to INR" value={fx} onChange={(e) => setFx(e.target.value)} /> : <span />}
                <div className="col-span-2 sm:col-span-5">
                  <Button size="sm" disabled={busy || !billNo.trim() || !amount} className="disabled:opacity-50" onClick={() => void submit(l.id)}>
                    {busy ? 'Saving…' : 'Record bill'}
                  </Button>
                </div>
              </div>
            )}
          </div>
        )
      })}
      {error && <p className="text-xs text-accent-coral">{error}</p>}
      {note && <p className="text-xs text-primary">{note}</p>}
    </Card>
  )
}
