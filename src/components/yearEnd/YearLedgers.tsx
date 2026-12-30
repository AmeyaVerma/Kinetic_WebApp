import { lazy, Suspense, useEffect, useState } from 'react'
import { ArrowUpRight, BookCheck } from 'lucide-react'
import { useAuthStore } from '../../store/useAuthStore'
import { fyLabel } from '../../lib/yearLedger'
import { useYearList } from '../../lib/yearLedgerApi'
import { fmtDay } from '../ui/format'

const Window = lazy(() => import('./YearLedgerWindow').then((m) => ({ default: m.YearLedgerWindow })))

/**
 * kr/110 (Siddharth, 30 Dec: "please make this compulsory"): in the last 30 days of the financial year this opens by itself for whoever works in Receivables.
 * Accounts staff cannot close it before every customer is asked. An Admin can, and gets it again each time the ERP opens. Once all are asked it comes once a day until the last ledger is closed.
 */
export function YearLedgerPrompt() {
  const { list, again } = useYearList(true, true), user = useAuthStore((s) => s.session?.user.id)
  const [shut, setShut] = useState(false), [on, setOn] = useState(false)
  const todo = list?.rows.filter((r) => r.state === 'todo').length ?? 0, left = list?.rows.filter((r) => r.state !== 'closed').length ?? 0, key = list ? `year-ledgers ${user} ${list.fy}` : ''
  useEffect(() => { if (!list || on || shut || !left) return; let day = ''; try { day = localStorage.getItem(key) ?? '' } catch { /* asked again */ } if (todo || day !== list.today) setOn(true) }, [list, on, shut, left, todo, key])
  if (!list || !on || shut) return null
  return <Suspense fallback={null}><Window list={list} open locked={todo > 0 && !list.admin} again={again} onClose={() => { setShut(true); if (!todo) try { localStorage.setItem(key, list.today) } catch { /* asked again */ } }} /></Suspense>
}

/** On Finance the whole year: how far the ledgers are. Before 2 March it says when it starts; it can be opened earlier. */
export function YearLedgerCard() {
  const { list, again } = useYearList(true, false), [open, setOpen] = useState(false)
  if (!list) return null
  const n = list.rows.length, done = list.rows.filter((r) => r.state === 'closed').length, todo = list.rows.filter((r) => r.state === 'todo').length
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} data-testid="year-ledger-card" className="group flex w-full flex-wrap items-center gap-3 rounded-[14px] border border-line bg-surface px-5 py-4 text-left hover:bg-surface-2">
        <BookCheck size={17} className="shrink-0 text-muted" />
        <span className="min-w-0 flex-1"><span className="block text-[14px] font-semibold text-heading">Year-end ledgers {fyLabel(list.fy)}</span>
          <span className="block text-[12.5px] text-muted">{list.open ? `${done} of ${n} customers closed${todo ? `, ${todo} not asked yet` : ''}` : `Starts ${fmtDay(list.starts)}. ${n} customer${n === 1 ? '' : 's'} so far`}</span></span>
        <ArrowUpRight size={15} className="text-muted transition group-hover:text-heading" />
      </button>
      {open && <Suspense fallback={null}><Window list={list} open locked={false} again={again} onClose={() => setOpen(false)} /></Suspense>}
    </>
  )
}
