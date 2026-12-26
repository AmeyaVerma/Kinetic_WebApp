import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { FileText, List } from 'lucide-react'
import { Card } from '../ui/Card'
import { COMPANY_SHORT, useCompanyKind } from '../../lib/company'
import { byOrder, useMyTodos } from '../../lib/myTodos'
import { WEEKLY_PATH, openWeeklyPdf, todoKind } from '../../lib/weeklyCheck'

const btn = 'inline-flex min-h-[28px] items-center gap-1 rounded-btn border border-border bg-surface px-2.5 py-1 text-[11.5px] font-semibold text-accent hover:border-accent hover:bg-accent-tint disabled:opacity-50 max-sm:min-h-[40px] max-sm:px-3.5'

/** The two buttons of the weekly check's to-do item. The report opens only while its own company is open, so another company shows a line instead. */
export function WeeklyTodoButtons({ id, title }: { id: string; title: string }) {
  const of = todoKind(title), here = useCompanyKind() === of
  const nav = useNavigate()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  if (!here) return <p className="mt-1 text-[11px] text-text-muted">Switch to {COMPANY_SHORT[of]} to open it.</p>
  return (
    <div className="mt-1.5">
      <div className="flex flex-wrap gap-1.5">
        <button type="button" disabled={busy} className={btn} onClick={() => { setBusy(true); setErr(''); void openWeeklyPdf(id).catch((e: Error) => setErr(e.message)).finally(() => setBusy(false)) }}><FileText size={13} /> {busy ? 'Opening…' : 'Open PDF'}</button>
        <button type="button" className={btn} onClick={() => nav(`${WEEKLY_PATH}?report=${id}`)}><List size={13} /> Open list</button>
      </div>
      {err && <p role="alert" className="mt-1 text-[11px] text-danger">{err}</p>}
    </div>
  )
}

/** My page: the weekly checks still on the to-do list. It reads the person's own list, so it is never on a page an Admin opens for somebody else. */
export function WeeklyTodoCard() {
  const items = useMyTodos((s) => s.items)
  const toggle = useMyTodos((s) => s.toggle)
  const mine = items.filter((t) => t.kind === 'weekly_check' && t.ref_id && !t.done_at).sort(byOrder)
  if (!mine.length) return null
  return (
    <Card className="mb-4 divide-y divide-row-line overflow-hidden" data-testid="my-weekly-check">
      {mine.map((t) => (
        <div key={t.id} className="flex flex-wrap items-end justify-between gap-3 px-5 py-3">
          <div className="min-w-0"><p className="text-fs-body font-semibold text-text">{t.title}</p><WeeklyTodoButtons id={t.ref_id!} title={t.title} /></div>
          <button type="button" onClick={() => toggle(t.id)} className={btn}>Done</button>
        </div>
      ))}
    </Card>
  )
}
