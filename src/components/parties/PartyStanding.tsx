import type { Standing } from '../../lib/partyLedger'
import type { PartyProformas } from '../customers/usePartyOwes'

const inr = (n: number) => `₹${Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** On top of a customer's ledger (kr/012): what they owe, the credit free to use, and the two together. */
export function PartyStanding({ s, from, vendor, pf }: { s: Standing; from: string; vendor: boolean; /** unpaid proformas, said apart: they are in no ledger */ pf?: PartyProformas | null }) {
  const zero = Math.abs(s.net) < 0.005
  const box: [string, string, string, string][] = [
    ['Owes us', inr(s.owes), s.owes > 0.005 ? 'On issued invoices' : pf?.n ? 'Nothing due on tax invoices' : 'Nothing due', 'text-text'],
    ['Credit free to use', inr(s.free), s.free < 0.005 ? 'No advance or extra money with us' : s.advances > 0.005 ? 'Advances not used yet' + (s.free - s.advances > 0.005 ? ', and money paid extra' : '') : 'Not set against an invoice yet', s.free > 0.005 ? 'text-ok' : 'text-text'],
    [zero ? 'Net' : s.net > 0 ? 'Net, still to pay' : 'Net, in credit', inr(s.net), zero ? (pf?.n ? 'Tax invoices settled' : 'All settled') : s.net > 0 ? 'After using the credit' : 'We hold this for them', s.net < -0.005 ? 'text-ok' : 'text-text'],
  ]
  return (
    <section aria-label="Where this customer stands today" data-testid="party-standing">
      <dl className="grid gap-2.5 sm:grid-cols-3">
        {box.map(([k, v, w, c]) => <div key={k} className="rounded-btn border border-border bg-surface px-4 py-3"><dt className="text-[13px] text-text-muted">{k}</dt><dd className={`text-[20px] font-semibold tabular-nums ${c}`}>{v}</dd><dd className="text-[12px] text-text-muted">{w}</dd></div>)}
      </dl>
      {!!pf?.n && <p className="mt-2 text-[13px] text-text" data-testid="standing-proformas">Unpaid proformas <b className="font-semibold tabular-nums">{inr(pf.inr)}</b> ({pf.n}), still to be paid and not in the figures above.</p>}
      <p className="mt-1.5 text-[12px] text-text-muted">Today, from {from}. Draft and proforma invoices are not counted.{vendor ? ' Their bills to us are not in these figures; they are in the ledger below.' : ''}</p>
    </section>
  )
}
