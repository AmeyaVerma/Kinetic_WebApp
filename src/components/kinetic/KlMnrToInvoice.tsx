import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '../ui/Button'
import { useKlMoney } from '../../lib/klMoney'
import { displayContainerNo } from '../../lib/klDomain'
import { loadToRecover } from '../../pages/kinetic/klMnr'

/**
 * Kinetic P7 on the booking's Invoicing tab: M&R jobs whose repair passed and whose user lines are to be recovered from
 * this booking's customer or agent. "Put on a debit note" opens the invoice editor with one line per repair, each starting
 * "M&R MR-0007"; saving the invoice links the job (1008), and the job closes when that invoice is paid. Admin and the
 * kl.amounts.view tick only.
 */
export function KlMnrToInvoice({ bookingId, onPrefill }: {
  bookingId: string
  onPrefill: (lines: { name: string; chargeCodeId: string | null; amount: number; currency: string }[]) => void
}) {
  const { seesAmounts } = useKlMoney()
  const [rows, setRows] = useState<Awaited<ReturnType<typeof loadToRecover>>>(null)
  const load = useCallback(async () => { if (seesAmounts) setRows(await loadToRecover(bookingId)) }, [bookingId, seesAmounts])
  useEffect(() => { void load() }, [load])
  if (!seesAmounts || !rows || rows.length === 0) return null

  return (
    <div className="rounded-card border border-border bg-surface p-4" data-testid="kl-mnr-to-invoice">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-fs-section font-semibold text-text">Repairs to recover</p>
          <p className="text-fs-caption text-text-muted">From <Link to="/mnr" className="text-accent hover:underline">M&amp;R</Link>. Put them on a KLDN debit note (or a KLINV); paying it closes the job.</p>
        </div>
        <Button size="sm" onClick={() => onPrefill(rows.map((r) => ({ name: `M&R ${r.jobNo} ${displayContainerNo(r.containerNo)}: ${r.repair}`, chargeCodeId: null, amount: r.amount, currency: r.currency })))}>Put on a debit note</Button>
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[480px] text-fs-body">
          <thead className="text-left text-fs-caption uppercase tracking-wide text-text-muted">
            <tr><th className="py-1.5 pr-3 font-medium">Job</th><th className="py-1.5 pr-3 font-medium">Container</th><th className="py-1.5 pr-3 font-medium">Repair</th><th className="py-1.5 text-right font-medium">Amount</th></tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t border-border">
                <td className="py-1.5 pr-3 font-mono text-text">{r.jobNo}</td>
                <td className="py-1.5 pr-3 font-mono text-text">{displayContainerNo(r.containerNo)}</td>
                <td className="py-1.5 pr-3 text-text-2">{r.repair}</td>
                <td className="py-1.5 text-right tabular-nums text-text">{r.currency} {r.amount.toLocaleString('en-IN')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
