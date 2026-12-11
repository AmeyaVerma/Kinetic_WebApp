import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { Loading } from '../ui/Loading'
import { useAccess } from '../../lib/access'
import { InvoicingPanel, type PrefillCharge } from '../invoicing/InvoicingPanel'
import { InvoicePdfButton } from '../invoicing/InvoicePdfButton'
import { fmtDate } from '../../lib/dates'
import { AdminTag, amountIn, thCls, useIsAdmin } from './shared'

/**
 * Screen 13, Booking invoicing. Drop-in for <InvoicingPanel> in the booking's Invoicing tab (same props).
 * Two cards: the freight invoice (USD, no GST) and the local invoice (INR, GST 18%), each with charge, quantity, rate and amount, totals,
 * Push draft to Zoho and Preview PDF. Cost totals (from vendor bills) are Admin only.
 * Staff see charge, quantity and status only, with "Ask Admin to raise". Accounts see amounts when ticked.
 * The full editor (add, edit, notes, receipts) stays underneath as "All documents".
 */
interface Inv { id: string; erp_ref: string | null; invoice_no: string | null; doc_kind: string; status: string; currency: string; grand_total: number | null; invoice_date: string; locked_at: string | null; zoho_invoice_id: string | null; zoho_status: string | null; type: string; tax_treatment: string | null }
interface Line { id: string; invoice_id: string; line_no: number | null; particulars: string; qty: number; uom: string | null; rate: number; amount: number; gst_rate: number | null }

type Props = { onHold?: boolean; booking?: { id: string; ref: string }; ff?: { id: string; ref: string }; partyId?: string | null; prefill?: { lines: PrefillCharge[]; nonce: number }; lane?: { mode?: string | null; origin?: string | null; destination?: string | null } }

const KINDS = [
  { cur: 'USD', title: 'Freight invoice', sub: 'USD, no GST' },
  { cur: 'INR', title: 'Local invoice', sub: 'INR, GST 18%' },
] as const

export function BookingInvoicingTab(props: Props) {
  const admin = useIsAdmin()
  const access = useAccess()
  const seeAmounts = admin || access.can('acc.amounts.view') || access.can('acc.invoice.create.use')
  const col = props.booking ? 'booking_id' : 'ff_shipment_id'
  const id = props.booking?.id ?? props.ff?.id
  const [inv, setInv] = useState<Inv[] | null>(null)
  const [lines, setLines] = useState<Line[]>([])
  const [cost, setCost] = useState<Record<string, number>>({})
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState('')
  const [open, setOpen] = useState(true)

  const load = useCallback(async () => {
    if (!id) { setInv([]); return }
    const { data } = await supabase.from('invoices').select('id, erp_ref, invoice_no, doc_kind, status, currency, grand_total, invoice_date, locked_at, zoho_invoice_id, zoho_status, type, tax_treatment').eq(col, id).eq('type', 'AR').is('deleted_at', null).in('doc_kind', ['Proforma', 'Tax Invoice']).neq('status', 'Cancelled').order('created_at', { ascending: false })
    const list = (data as Inv[]) ?? []
    setInv(list)
    if (list.length) {
      const { data: l } = await supabase.from('invoice_lines').select('id, invoice_id, line_no, particulars, qty, uom, rate, amount, gst_rate').in('invoice_id', list.map((x) => x.id)).order('line_no')
      setLines((l as Line[]) ?? [])
    } else setLines([])
    if (admin && col === 'ff_shipment_id') {
      const { data: v } = await supabase.from('vendor_bills').select('currency, amount').eq('ff_shipment_id', id)
      const c: Record<string, number> = {}
      for (const r of (v as { currency: string; amount: number }[]) ?? []) c[r.currency] = (c[r.currency] ?? 0) + Number(r.amount)
      setCost(c)
    }
  }, [id, col, admin])
  useEffect(() => { void load() }, [load])

  const push = async (i: Inv) => {
    setBusy(i.id); setMsg('')
    const { error } = await supabase.functions.invoke('zoho-invoice', { body: { invoice_id: i.id, action: 'push' } })
    let text = ''
    if (error) {
      text = error.message
      try { const b = await (error as unknown as { context?: Response }).context?.json(); if (b?.error) text = b.error } catch { /* keep */ }
      if (/not found|failed to send|404/i.test(text)) text = 'Zoho is not connected yet. Nothing was sent.'
    }
    await supabase.rpc('zoho_note_failure', { p_id: i.id, p_error: text })
    setBusy(''); setMsg(text || 'Draft pushed to Zoho.'); await load()
  }

  if (!inv) return <Loading />
  const state = (i: Inv) => (i.zoho_invoice_id ? 'In Zoho' : i.locked_at ? 'Created' : 'Draft')

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {KINDS.map((k) => {
          const mine = inv.filter((i) => i.currency === k.cur)
          const first = mine[0]
          const ls = first ? lines.filter((l) => l.invoice_id === first.id) : []
          const total = mine.reduce((a, i) => a + Number(i.grand_total ?? 0), 0)
          return (
            <section key={k.cur} className="rounded-card border border-border bg-surface" data-testid={`inv-card-${k.cur}`}>
              <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
                <div>
                  <h3 className="text-[14px] font-semibold text-text">{k.title}</h3>
                  <p className="text-[12px] text-text-muted">{k.sub}{first ? ` · ${first.erp_ref ?? first.invoice_no ?? 'Draft'} · ${fmtDate(first.invoice_date)}` : ''}</p>
                </div>
                {first && <span className="rounded bg-surface-head px-2 py-0.5 text-[11px] font-semibold text-text-2">{state(first)}</span>}
              </header>
              {!first ? (
                <div className="px-4 py-6 text-[13px] text-text-muted">
                  Not raised yet.{!seeAmounts && ' Ask Admin to raise.'}
                  {seeAmounts && ' Use Add in All documents below to raise it from the rates.'}
                </div>
              ) : (
                <>
                  <table className="w-full text-[12px]">
                    <thead><tr className="bg-surface-head"><th className={thCls}>Charge</th><th className={`${thCls} text-right`}>Qty</th>{seeAmounts && <><th className={`${thCls} text-right`}>Rate</th><th className={`${thCls} text-right`}>Amount</th></>}</tr></thead>
                    <tbody>
                      {ls.map((l) => (
                        <tr key={l.id} className="h-11 border-t border-border">
                          <td className="px-3 text-text">{l.particulars}</td>
                          <td className="px-3 text-right font-mono text-text-2">{Number(l.qty)}{l.uom ? ` ${l.uom}` : ''}</td>
                          {seeAmounts && <><td className="px-3 text-right font-mono text-text-2">{amountIn(k.cur, l.rate)}</td><td className="px-3 text-right font-mono text-text">{amountIn(k.cur, l.amount)}</td></>}
                        </tr>
                      ))}
                      {ls.length === 0 && <tr><td colSpan={4} className="px-3 py-4 text-center text-text-muted">No lines yet.</td></tr>}
                    </tbody>
                    {seeAmounts && (
                      <tfoot>
                        <tr className="border-t border-border bg-surface-head"><td className="px-3 py-2 text-[12px] font-semibold text-text" colSpan={3}>Total{k.cur === 'INR' ? ' (with GST)' : ''}</td><td className="px-3 py-2 text-right font-mono text-[13px] font-semibold text-text">{amountIn(k.cur, total)}</td></tr>
                        {admin && cost[k.cur] !== undefined && (
                          <tr className="border-t border-border"><td className="px-3 py-2 text-[12px] text-text-muted" colSpan={3}>Cost (vendor bills) <AdminTag /></td><td className="px-3 py-2 text-right font-mono text-[12px] text-text-2">{amountIn(k.cur, cost[k.cur])}</td></tr>
                        )}
                      </tfoot>
                    )}
                  </table>
                  <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-3">
                    {seeAmounts ? (
                      <>
                        <InvoicePdfButton invoiceId={first.id} label="Preview PDF" />
                        {!first.zoho_invoice_id && <Button size="sm" variant="secondary" disabled={busy === first.id} onClick={() => void push(first)}>{busy === first.id ? 'Pushing…' : 'Push draft to Zoho'}</Button>}
                      </>
                    ) : (
                      <span className="text-[12px] text-text-muted">Status: {state(first)}. Ask Admin to raise or change it.</span>
                    )}
                  </div>
                </>
              )}
            </section>
          )
        })}
      </div>
      {msg && <p className="text-[12px] text-text">{msg}</p>}
      {seeAmounts && (
        <div>
          <button className="mb-2 text-[12px] font-medium text-link hover:underline" onClick={() => setOpen((v) => !v)}>{open ? 'Hide all documents' : 'Show all documents (add, edit, notes, receipts)'}</button>
          {open && <InvoicingPanel {...props} />}
        </div>
      )}
    </div>
  )
}
