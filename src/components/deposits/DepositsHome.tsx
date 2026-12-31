import { useMemo, useState } from 'react'
import { useShowAll } from '../../lib/exportAll'
import { daysSince, daysWord, heldSum, isDue, viewOf, type Deposit } from '../../lib/deposits'
import { amountIn, todayIst } from '../finance/shared'
import type { HomePart } from '../ops/HomeSections'
import { Card } from '../ops/ui'
import { DepositDialog, useDeposits } from './Deposits'

const FIRST = 5
/** Kinetic Home (siddharth, 31 Dec): "show a list of security deposits still with us after empty return for kinetic so we know". For Admins and whoever sees payments received. */
export function useDepositsPart(on: boolean): HomePart | false {
  const { rows, again } = useDeposits({}, on)
  const due = useMemo(() => rows && viewOf(rows, 'after'), [rows])
  if (!on || !due?.length) return false // nothing waits: no card
  return { key: 'deposits', n: due.length, node: <DepositsAfterEmpty rows={due} again={again} /> }
}
function DepositsAfterEmpty({ rows, again }: { rows: Deposit[]; again: () => void }) {
  const [all, setAll] = useShowAll(), [open, setOpen] = useState('')
  const today = todayIst(), cur = rows.find((d) => d.id === open && isDue(d))
  return (
    <Card title={<span className="inline-flex items-center gap-2">Security deposits still with us<span className="rkc-pill rkc-pill-warn">{rows.length}</span></span>} right={<span className="text-xs text-text-muted">{amountIn('INR', heldSum(rows), 0)}, empties are back</span>}>
      <div className="rkc-pad" data-testid="deposits-after-empty">
        <ul className="rkc-week-list !mt-0">{(all ? rows : rows.slice(0, FIRST)).map((d) => (
          <li key={d.id}><button type="button" onClick={() => setOpen(d.id)} className="rkc-week-row !block w-full text-left" title="Use it on an invoice or give it back">
            <span className="flex items-center justify-between gap-3"><span className="rkc-week-title whitespace-nowrap">{d.booking}</span><b className="shrink-0 text-[13px] tabular-nums">{amountIn('INR', Number(d.left), 0)}</b></span>
            <span className="flex items-baseline justify-between gap-3"><span className="rkc-action-sub block min-w-0 truncate">{d.party}</span><span className="shrink-0 text-[12px] text-text-muted">empty back {daysWord(daysSince(d.empty_on!, today))}</span></span>
          </button></li>))}</ul>
        {rows.length > FIRST && <button type="button" className="rkc-link !ml-0 min-h-10 sm:min-h-0" aria-expanded={all} onClick={() => setAll((v) => !v)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button>}
        {cur && <DepositDialog d={cur} onClose={() => setOpen('')} onChanged={again} />}
      </div>
    </Card>
  )
}
