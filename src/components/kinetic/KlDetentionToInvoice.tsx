import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Button } from '../ui/Button'
import { useKlMoney } from '../../lib/klMoney'
import { displayContainerNo } from '../../lib/klDomain'
import { fmtDate } from '../../lib/dates'
import { detentionLine, dndRpc, loadDraftBills, type DndBill } from '../../pages/kinetic/klDnd'

/**
 * Kinetic P4 on the booking's Invoicing tab: detention bills raised on Free days and D&D (K13) wait here until Accounts
 * puts them on a KLINV. "Put on a KLINV" opens the invoice editor with one line per bill; when the invoice is saved,
 * 1005 links each bill to it, so no day can be invoiced twice. Admin and kl.amounts.view only.
 */
export function KlDetentionToInvoice({ bookingId, onPrefill }: {
  bookingId: string
  onPrefill: (lines: { name: string; chargeCodeId: string | null; amount: number; currency: string }[]) => void
}) {
  const { seesAmounts } = useKlMoney()
  const [bills, setBills] = useState<DndBill[] | null>(null)
  const [msg, setMsg] = useState('')
  const load = useCallback(async () => {
    if (!seesAmounts) return
    const r = await loadDraftBills(bookingId)
    setBills(r.missing ? [] : r.bills)
  }, [bookingId, seesAmounts])
  useEffect(() => { void load() }, [load])
  const put = (l: DndBill[]) => onPrefill(l.map((b) => ({ name: detentionLine(b), chargeCodeId: null, amount: b.amount, currency: b.currency })))
  // "Make invoice" on My work (?put=detention) opens the invoice with these lines in it, not an empty one
  const [sp, setSp] = useSearchParams(), wanted = sp.get('put') === 'detention' && bills !== null
  useEffect(() => {
    if (!wanted) return
    const next = new URLSearchParams(sp); next.delete('put'); setSp(next, { replace: true })
    if (bills?.length) put(bills)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted])
  if (!seesAmounts || !bills || bills.length === 0) return null

  return (
    <div className="rounded-card border border-border bg-surface p-4" data-testid="kl-detention-to-invoice">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-fs-section font-semibold text-text">Detention waiting for an invoice</p>
          <p className="text-fs-caption text-text-muted">Raised on <Link to="/dnd" className="text-accent hover:underline">Free days &amp; D&amp;D</Link>. Put them on a KLINV; saving the invoice marks them billed.</p>
        </div>
        <Button size="sm" onClick={() => put(bills)}>Put on a KLINV</Button>
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[520px] text-fs-body">
          <thead className="text-left text-fs-caption uppercase tracking-wide text-text-muted">
            <tr><th className="py-1.5 pr-3 font-medium">Container</th><th className="py-1.5 pr-3 font-medium">Days billed</th><th className="py-1.5 pr-3 text-right font-medium">Days</th><th className="py-1.5 pr-3 text-right font-medium">Amount</th><th className="py-1.5" /></tr>
          </thead>
          <tbody>
            {bills.map((b) => (
              <tr key={b.id} className="border-t border-border">
                <td className="py-1.5 pr-3 font-mono text-text">{displayContainerNo(b.containerNo)}</td>
                <td className="py-1.5 pr-3 text-text-2">{fmtDate(b.from)} to {fmtDate(b.to)}</td>
                <td className="py-1.5 pr-3 text-right tabular-nums text-text">{b.days}</td>
                <td className="py-1.5 pr-3 text-right tabular-nums text-text">{b.currency} {b.amount.toLocaleString('en-IN')}</td>
                <td className="py-1.5 text-right">
                  <button className="text-fs-caption text-text-muted hover:text-chip-hold-fg" onClick={async () => {
                    const e = await dndRpc('kl_cancel_detention', { p_billing: b.id })
                    setMsg(e ?? 'Bill taken back. The days can be raised again.')
                    void load()
                  }}>Take back</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {msg && <p className="mt-2 text-fs-caption text-text-muted">{msg}</p>}
    </div>
  )
}
