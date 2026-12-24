import type { ApprovalRequest } from '../../lib/invoiceApprovals'
import type { Outstanding } from '../../lib/outstandingByCustomer'
import type { Report } from '../../lib/companyReport'
import { marginOf, owedBesides, owedText, ratesGap } from '../../lib/mdHome'

/** "Before you decide" (F160, mockup 2) beside a proforma on the MD view: what this customer owes besides it, and the booking's freight margin. The check against the booking and the line's invoice stands under it, as before. */
export function DecideFacts({ r, out, report }: { r: ApprovalRequest; out: Outstanding | null; report: Report | null | undefined }) {
  const other = out ? owedBesides(out, r.invoice_id) : null, ship = report?.ships.find((s) => s.id === r.ff_id), m = ship ? marginOf(ship) : null, gap = ship ? ratesGap(ship) : null
  const lack = gap && [gap.buy ? 'buy' : '', gap.sell ? 'sell' : ''].filter(Boolean).join(' and ')
  return (
    <dl data-testid="decide-facts" className="flex flex-wrap gap-x-8 gap-y-1 border-b border-border px-3 py-2.5 text-[13.5px] md:px-5">
      <div className="flex items-baseline gap-2 max-sm:w-full max-sm:justify-between"><dt className="text-text-muted">Customer also owes</dt><dd className="font-semibold tabular-nums text-text">{!out ? 'Reading…' : other === null ? 'Not known' : other.length ? owedText(other) : 'Nothing else'}</dd></div>
      {r.ff_id && <div className="flex items-baseline gap-2 max-sm:w-full max-sm:justify-between"><dt className="text-text-muted">Freight margin</dt><dd className="font-semibold tabular-nums text-text">{report === undefined ? 'Reading…' : m ? m.map((x) => `${x.currency} ${x.amount.toLocaleString('en-US')}`).join(' + ') : lack ? `${lack[0].toUpperCase()}${lack.slice(1)} not entered` : 'Not known'}</dd></div>}
    </dl>
  )
}
