import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { Lock, RefreshCw } from 'lucide-react'
import { PageHeader } from '../../components/ui/PageHeader'
import { InHero } from '../../components/ui/heroSlot'
import { HeroFigures } from '../../components/ui/rksCards'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Chip, type ChipVariant } from '../../components/ui/Chip'
import { EmptyState } from '../../components/ui/EmptyState'
import { Loading } from '../../components/ui/Loading'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate } from '../../lib/dates'
import { useCompanyKind } from '../../lib/company'
import { DEPTS, clock, dayText, isOld, listMorningFine, notToday, refreshText, shortDay, useMorning, useMorningDepts, useMorningFresh, weekday, type MorningFine, type MorningRow } from '../../lib/morning'

const TONE: Record<string, ChipVariant> = { red: 'hold', amber: 'customs', blue: 'transit', green: 'delivered', grey: 'booked' }
const deptId = (name: string) => `morning-${name.split(' ')[0].toLowerCase()}`

/** Morning summary (M1): what needs a look today, by department. Each person has their own, with their own departments; anyone without one who types the address goes Home, and the database gives them nothing anyway. */
export function MorningPage() {
  const depts = useMorningDepts()
  if (depts === null) return <Loading rows={6} />
  return depts.length ? <Summary mine={depts} /> : <Navigate to="/home" replace />
}

function Summary({ mine }: { mine: string[] }) {
  const depts = DEPTS.filter((d) => mine.includes(d.name)), all = depts.length === DEPTS.length
  const { report, rows, status, load, opened } = useMorning()
  const [fine, setFine] = useState<MorningFine[]>([])
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const readFine = useCallback(() => listMorningFine().then(setFine, () => undefined), [])
  useMorningFresh(true)
  useEffect(() => { void readFine() }, [readFine])
  // the red dot on the to-do button goes when the page has shown it
  useEffect(() => { if (status === 'ready') opened() }, [status, report?.id, report?.opened_at, opened])

  const open = useMemo(() => rows.filter((r) => r.state === 'open'), [rows])
  const done = rows.filter((r) => r.state === 'fixed')

  const refresh = async () => {
    setBusy(true); setMsg(null)
    const before = new Set(open.map((r) => r.item_key)), day = report?.for_day
    const { error } = await supabase.rpc('rks_morning_refresh')
    if (error) setMsg({ text: 'It could not be checked again. Please try once more.', bad: true })
    else {
      await load()
      const now = useMorning.getState()
      const live = new Set(now.rows.filter((r) => r.state === 'open').map((r) => r.item_key))
      setMsg({ text: day !== now.report?.for_day ? 'Today\'s summary is made.' : refreshText(before, live) })
    }
    setBusy(false)
  }
  // the very first time there is nothing to show yet: make it now instead of an empty page
  const first = useRef(false)
  useEffect(() => { if (status === 'ready' && !report && !first.current) { first.current = true; void refresh() } })
  // opened later in the day it is checked again by itself, so nobody works from the list of 8:00 AM
  const again = useRef(false)
  useEffect(() => { if (status === 'ready' && report && !busy && !again.current) { again.current = true; if (isOld(report)) void refresh() } })
  const sayFine = async (r: MorningRow) => {
    setMsg(null)
    const { error } = await supabase.rpc('rks_check_say_fine', { p_row: r.id })
    if (error) { setMsg({ text: error.message, bad: true }); return }
    await Promise.all([load(), readFine()])
  }
  const undoFine = async (f: MorningFine) => {
    setMsg(null)
    const { error } = await supabase.rpc('rks_check_undo_fine', { p_fine: f.id })
    if (error) { setMsg({ text: error.message, bad: true }); return }
    await supabase.rpc('rks_morning_refresh') // it comes back only when it is still true
    await Promise.all([load(), readFine()])
  }

  if (status === 'idle' || (!report && busy)) return <Loading rows={8} />
  const failed = report?.status === 'failed'
  const late = report ? notToday(report.for_day) : ''
  const approvalsClear = !!report && !rows.some((r) => /^(m_approve|mk_bl_yes|mk_pass|mk_customs)$/.test(r.rule) && r.state !== 'fixed') && !/Proformas waiting/.test(report.health ?? '')
  return (
    <div className="space-y-4">
      <PageHeader title="Morning summary" subtitle={
        <>{report && <span className="block">{weekday(report.for_day)}, {shortDay(report.for_day)} {report.for_day.slice(0, 4)}, {clock(report.made_at)}{report.checked_at && clock(report.checked_at) !== clock(report.made_at) && ` · Checked at ${clock(report.checked_at)}`}</span>}
          <span className="inline-flex items-center gap-1.5"><Lock size={12} /> Only you can see this page</span></>}
        actions={<Button disabled={busy} className="max-sm:min-h-[40px]" onClick={() => void refresh()} title="Checks everything again now"><span className="inline-flex items-center gap-1.5"><RefreshCw size={14} aria-hidden="true" /> {busy ? 'Checking…' : 'Refresh'}</span></Button>} />
      {report && !failed && (
        <InHero><HeroFigures testId="morning-figures" items={depts.map((d) => ({ label: d.name, value: open.filter((r) => r.dept === d.name).length, note: all ? d.who : undefined,
          onClick: () => document.getElementById(deptId(d.name))?.scrollIntoView({ block: 'start' }) }))} /></InHero>
      )}
      <div aria-live="polite">{msg && <p role={msg.bad ? 'alert' : undefined} className={`rounded-card bg-surface-head px-3 py-2 text-fs-body ${msg.bad ? 'text-danger' : 'text-text'}`}>{msg.text}</p>}</div>
      {late && !failed && <p className="badge-warn rounded-card px-3 py-2 text-fs-body font-medium">{late}</p>}
      {status === 'error' ? <Card><EmptyState title="The summary could not be read" hint="Please try again in a minute." /></Card>
        : !report ? <Card><EmptyState title="No summary yet" hint="The first one comes at 8:00 AM, Monday to Saturday. Press Refresh to make one now." /></Card>
        : failed ? <Card><EmptyState title={`The summary of ${shortDay(report.for_day)} could not be made`} hint="Press Refresh to try again." /></Card> : (
          <>
            {report.health && <p role="alert" className="rounded-card bg-surface-head px-3 py-2 text-fs-body text-danger">{report.health}</p>}
            {open.length === 0 && !report.health && <Card><EmptyState title="Nothing urgent today" hint={all ? 'Every department is clear.' : 'Your list is clear.'} /></Card>}
            {open.length > 0 && (
              <div className={'flex flex-col gap-4 lg:grid lg:items-start ' + (depts.length > 1 ? 'lg:grid-cols-2' : '')}>
                {(depts.length > 1 ? [0, 1] : [0]).map((col) => (
                  <div key={col} className="contents min-w-0 flex-col gap-4 lg:flex">
                    {depts.map((d, i) => (all ? d.col : i) === col && (
                      <Dept key={d.name} name={d.name} who={all ? d.who : ''} order={i} rows={open.filter((r) => r.dept === d.name)} forDay={report.for_day} onFine={sayFine} clear={d.name === 'Rates and approvals' && approvalsClear} />
                    ))}
                  </div>
                ))}
              </div>
            )}
            <Done title="Done or changed since the morning" rows={done.filter((r) => !r.done_before)} />
            <Done title="Done or changed since the last summary" rows={done.filter((r) => r.done_before)} />
            {fine.length > 0 && (
              <Fold title="Marked as fine" n={fine.length}>
                {fine.map((f) => (
                  <div key={f.id} className="flex items-center justify-between gap-3 px-5 py-2.5">
                    <p className="min-w-0 text-fs-table text-text-2"><span className="font-semibold text-text">{f.ref ?? f.title}</span> {f.what} <span className="text-text-muted">· {fmtDate(f.said_at)}</span></p>
                    <Button size="sm" variant="secondary" className="shrink-0 max-sm:min-h-[40px]" onClick={() => undoFine(f)}>Undo</Button>
                  </div>
                ))}
              </Fold>
            )}
          </>
        )}
    </div>
  )
}

const ORDER = ['order-1', 'order-2', 'order-3', 'order-4', 'order-5']
function Dept({ name, who, order, rows, forDay, onFine, clear }: { name: string; who: string; order: number; rows: MorningRow[]; forDay: string; onFine: (r: MorningRow) => Promise<void>; clear: boolean }) {
  const kinetic = useCompanyKind() === 'kinetic'
  return (
    <Card id={deptId(name)} className={`scroll-mt-24 overflow-hidden ${ORDER[order]} lg:order-none`}>
      <div className="flex items-center gap-2.5 border-b border-border px-5 pb-3 pt-4">
        <h2 className="text-fs-section font-semibold text-text">{name}{rows.length > 0 && <span className="ml-2.5 whitespace-nowrap rounded-badge bg-surface-head px-2 py-0.5 text-xs font-semibold text-text-2">{rows.length}</span>}</h2>
        <span className="ml-auto shrink-0 text-fs-table text-text-muted">{who}</span>
      </div>
      {rows.length === 0 && !clear ? <p className="px-5 py-4 text-fs-body text-text-muted">Nothing to look at.</p> : (
        <ul className="divide-y divide-row-line">
          {rows.map((r) => {
            const age = dayText(r.first_seen, forDay)
            return (
              <li key={r.id} className="grid grid-cols-[1fr_auto] items-center gap-x-3 px-5 py-2.5 sm:grid-cols-[92px_minmax(0,1fr)_auto] sm:items-start sm:gap-x-3">
                <span className="sm:pt-px"><Chip variant={TONE[r.tone ?? 'grey']}>{r.tag}</Chip></span>
                <Link to={r.link ?? '/home'} className="group col-span-2 min-w-0 no-underline max-sm:order-3 max-sm:py-1 sm:col-span-1">
                  <span className="block break-words text-fs-body text-text"><span className="font-semibold text-link group-hover:underline">{r.ref}</span> {r.what}{!r.note && <Age text={age} />}</span>
                  {r.note && <span className="mt-0.5 block break-words text-fs-table text-text-muted">{r.note}<Age text={age} /></span>}
                </Link>
                <Button size="sm" variant="ghost" className="whitespace-nowrap text-text-muted max-sm:order-2 max-sm:-my-1.5 max-sm:-mr-2 max-sm:min-h-[40px] sm:-my-1" title="Take it off the list. It comes back only if something about it changes." onClick={() => onFine(r)}>This is fine</Button>
              </li>
            )
          })}
          {clear && (
            <li className="flex items-center gap-3 px-5 py-2.5"><span className="shrink-0 sm:w-[92px]"><Chip variant="delivered">Clear</Chip></span><span className="text-fs-body text-text">{kinetic ? 'No proforma, BL, release or Customs hold is waiting for a decision' : 'No proforma is waiting for a decision'}</span></li>
          )}
        </ul>
      )}
    </Card>
  )
}

/** "2nd day": the line stood on the last summary too. */
const Age = ({ text }: { text: string }) => (text ? <span className="whitespace-nowrap text-fs-table font-semibold text-text-muted"> · {text}</span> : null)

function Done({ title, rows }: { title: string; rows: MorningRow[] }) {
  if (!rows.length) return null
  return (
    <Fold title={title} n={rows.length}>
      {rows.map((r) => (
        <p key={r.id} className="px-5 py-2.5 text-fs-table text-text-muted">
          <span className="line-through">{r.link ? <Link to={r.link} className="font-semibold text-link">{r.ref}</Link> : <span className="font-semibold">{r.ref}</span>} {r.what}</span>
          {r.done_at && !r.done_before && <span className="whitespace-nowrap"> · seen at {clock(r.done_at)}</span>}
        </p>
      ))}
    </Fold>
  )
}

function Fold({ title, n, children }: { title: string; n: number; children: React.ReactNode }) {
  return (
    <Card className="overflow-hidden">
      <details>
        <summary className="flex min-h-[44px] cursor-pointer items-center gap-2 px-5 py-2.5 text-fs-body font-semibold text-text">{title}<span className="font-normal text-text-muted">{n}</span></summary>
        <div className="divide-y divide-row-line border-t border-border">{children}</div>
      </details>
    </Card>
  )
}
