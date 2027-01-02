import { rs, dayWord } from '../../lib/companyFigures'
import { ageing, type Aged } from '../../lib/moneyFigures'
import type { OwedDoc } from '../../lib/customerFigures'
import { plural } from '../ops/format'
import { FigTable } from './FigTable'

/** Outstanding per customer in three bands by the age of the invoice (January change 31). One table for Money and the Company report. */
export function Ageing({ owed, today }: { owed: OwedDoc[]; today: string }) {
  const rows = ageing(owed, today), old = rows.reduce<Aged | null>((a, r) => (r.oldest !== null && r.oldest > (a?.oldest ?? -1) ? r : a), null)
  const band = (v: (r: Aged) => number) => ({ num: true as const, v: (r: Aged) => v(r), show: (r: Aged) => (v(r) ? rs(v(r)) : <span className="oex-mut">—</span>), fmt: rs })
  return <FigTable title="Outstanding ageing" testId="ageing" period={[`As on ${dayWord(today)}`]} rows={rows} id={(r) => r.key} max={25} empty="Nothing is Outstanding." to={(r) => `/customers?c=${encodeURIComponent(r.key)}`}
    cols={[{ head: 'Customer', v: (r) => r.name, wrap: true }, { head: 'Invoices', num: true, v: (r) => r.n }, { head: '0 to 30 days', ...band((r) => r.a) }, { head: '31 to 60 days', ...band((r) => r.b) }, { head: 'Over 60 days', ...band((r) => r.c), tone: (n) => (n ? 'cf-down' : '') }, { head: 'Outstanding', num: true, strong: true, v: (r) => r.sum, fmt: rs }]}
    foot={<>Days are counted from the date of the invoice.{old?.oldest != null && ` The oldest is ${plural(old.oldest, 'day')} old: ${old.name}.`}</>} />
}
