import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useFeature } from '../../lib/features'
import { useAccess } from '../../lib/access'
import { NvoccLeftOut } from '../invoicing/NvoccLeftOut'
import { inrShort } from '../../lib/companyReport'
import { customersOwe, heldWords, owedParts, type CustomersOwe } from '../../lib/customersOwe'

/**
 * F62, F170 (RKS): above a list that shows only some of what customers owe, the whole figure with its parts, the same as Home, Finance and the
 * Company report, and a link to the one full list. Nothing for someone who may not see what customers owe, or at a company without the switch.
 */
export function OwedNote({ here, leftOutSaid }: { /** the page already says that NVOCC is left out */ leftOutSaid?: boolean; /** what the list below holds, in a few words */ here: string }) {
  const on = useFeature('owed_one_figure'), full = useAccess().can('fin.receivables.view')
  const [o, setO] = useState<CustomersOwe | null>(null)
  useEffect(() => { if (!on) return; let live = true; void customersOwe().then((r) => { if (live) setO(r) }); return () => { live = false } }, [on])
  if (!on || (!o?.n && !o?.held?.n)) return null
  return (
    <div className="rounded-card border border-border bg-surface px-4 py-3 text-[13px] text-text" data-testid="owed-note">
      Customers owe <b className="font-semibold">{inrShort(Number(o.inr))}</b> in all{o.n ? ': ' : ''}{owedParts(o).map((p) => `${p.label.charAt(0).toLowerCase()}${p.label.slice(1)} ${inrShort(p.inr)}`).join('; ')}. <span className="text-text-muted">{here}</span>{!!o.agents?.n && <> Agents owe {inrShort(Number(o.agents.inr))} on their statements, not in this figure.</>}{!!o.held?.n && <> Not counted: {inrShort(Number(o.held.inr))} on {heldWords(o.held)}.</>}
      {full && <> <Link className="font-semibold text-link hover:underline" to="/finance/receivables">Open the full list</Link></>}
      {!leftOutSaid && <NvoccLeftOut className="mt-1 block" />}
    </div>
  )
}
