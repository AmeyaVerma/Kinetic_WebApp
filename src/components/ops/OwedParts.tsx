import { Link } from 'react-router-dom'
import { inr, plural } from './format'
import { heldWords, owedParts, type CustomersOwe } from '../../lib/customersOwe'
import type { OwedPart } from '../../lib/companyReport'

/** What customers owe by its parts, under the total (F62): tax invoices, proformas, older invoices in Zoho only; the group companies apart when asked for. */
export function OwedParts({ parts, links = {}, group = false }: { parts: CustomersOwe['parts']; links?: Partial<Record<OwedPart, string>>; group?: boolean }) {
  const rows = owedParts({ parts }, group)
  if (!rows.length) return null
  return (
    <ul className="mt-3 divide-y divide-border border-t border-border" data-testid="owed-parts">
      {rows.map((r) => {
        const body = <><span className="min-w-0 text-[13px] text-text">{r.label}<span className="ml-1.5 text-[12px] text-text-muted">{plural(r.n, 'invoice')}</span></span><span className="shrink-0 text-[13px] font-semibold tabular-nums text-text">{inr(r.inr)}</span></>
        const cls = `flex min-w-0 flex-1 items-center justify-between gap-3 py-1.5 ${r.part === 'group' ? 'opacity-70' : ''}`, to = links[r.part]
        return <li key={r.part} className="flex min-h-10">{to ? <Link to={to} className={`${cls} hover:text-accent hover:underline`}>{body}</Link> : <div className={cls}>{body}</div>}</li>
      })}
    </ul>
  )
}

/** kr/066: the unpaid proformas that are not in the figure, on one small line. Nothing when every proforma is approved, or before SQL 4032. */
export function HeldLine({ held, to }: { held: CustomersOwe['held']; to?: string }) {
  const words = heldWords(held)
  if (!held || !words) return null
  const body = <>Not counted, {inr(Number(held.inr))} on {words}</>
  return <p className="mt-3 border-t border-border pt-2 text-[12.5px] text-text-muted" data-testid="owed-held">{to ? <Link to={to} className="hover:text-accent hover:underline">{body}</Link> : body}</p>
}
