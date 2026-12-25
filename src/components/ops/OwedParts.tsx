import { Link } from 'react-router-dom'
import { inr, plural } from './format'
import { owedParts, type CustomersOwe } from '../../lib/customersOwe'
import type { OwedPart } from '../../lib/companyReport'

/** What customers owe by its parts, under the total (F62): tax invoices, proformas, older invoices in Zoho only; the group companies apart when asked for. */
export function OwedParts({ parts, links = {}, group = false }: { parts: CustomersOwe['parts']; links?: Partial<Record<OwedPart, string>>; group?: boolean }) {
  const rows = owedParts({ parts }, group)
  if (!rows.length) return null
  return (
    <dl className="mt-3 divide-y divide-border border-t border-border" data-testid="owed-parts">
      {rows.map((r) => {
        const body = <><dt className="min-w-0 text-[13px] text-text">{r.label}<span className="ml-1.5 text-[12px] text-text-muted">{plural(r.n, 'invoice')}</span></dt><dd className="shrink-0 text-[13px] font-semibold tabular-nums text-text">{inr(r.inr)}</dd></>
        const cls = `flex min-h-10 items-center justify-between gap-3 py-1.5 ${r.part === 'group' ? 'opacity-70' : ''}`, to = links[r.part]
        return to ? <Link key={r.part} to={to} className={`${cls} hover:text-accent hover:underline`}>{body}</Link> : <div key={r.part} className={cls}>{body}</div>
      })}
    </dl>
  )
}
