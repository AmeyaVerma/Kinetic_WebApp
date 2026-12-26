import { useEffect, useMemo, useState } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router-dom'
import { Lock } from 'lucide-react'
import { PageHeader } from '../../components/ui/PageHeader'
import { InHero } from '../../components/ui/heroSlot'
import { HeroFigures, MoreRows } from '../../components/ui/rksCards'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { FilterChips } from '../../components/ui/FilterChips'
import { EmptyState } from '../../components/ui/EmptyState'
import { Loading } from '../../components/ui/Loading'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate } from '../../lib/dates'
import { ageText, countsOf, downloadWeekly, groupRows, listFine, listPutRight, listReports, reportRows, useMayPutRight, useWeeklyReader, type CheckGroup, type CheckReport, type CheckRow, type FineRow } from '../../lib/weeklyCheck'

const SHOW = 4

/**
 * Weekly check (W1): the report the database makes every Friday night, for one person. It is on his profile menu and nowhere else; anyone else who
 * types the address goes Home, and the database gives them nothing anyway.
 */
export function WeeklyCheckPage() {
  const reader = useWeeklyReader(), putRight = useMayPutRight(reader)
  if (reader === null) return <Loading rows={6} />
  return reader ? <Report /> : putRight ? <PutRight /> : <Navigate to="/home" replace />
}

/** Kinetic, for the admins the report is not made for: wrong and missing values, asked now by the same rules. */
function PutRight() {
  const [rows, setRows] = useState<CheckRow[] | null>(null)
  const [dept, setDept] = useState('All')
  const [msg, setMsg] = useState('')
  useEffect(() => {
    let live = true
    listPutRight().then((r) => { if (live) setRows(r) }, () => { if (live) { setRows([]); setMsg('The list could not be read. Please try again.') } })
    return () => { live = false }
  }, [])
  if (rows === null) return <Loading rows={6} />
  const depts = ['All', ...new Set(groupRows(rows).map((g) => g.dept))], on = depts.includes(dept) ? dept : 'All'
  const pick = (grp: CheckRow['grp']) => groupRows(rows.filter((r) => r.grp === grp && (on === 'All' || r.dept === on)))
  return (
    <div className="space-y-4">
      <PageHeader title="To put right" subtitle="Wrong or missing values, for Admins. Press a number to open the place to correct it. A corrected line is gone the next time you open this page." />
      {msg && <p role="alert" className="rounded-card bg-surface-head px-3 py-2 text-fs-body text-danger">{msg}</p>}
      {depts.length > 2 && <FilterChips options={depts} value={on} onChange={setDept} counts={Object.fromEntries(depts.map((d) => [d, d === 'All' ? rows.length : rows.filter((r) => r.dept === d).length]))} className="max-sm:[&_button]:min-h-[40px]" />}
      {!msg && <Section title="Wrong" tone="danger" groups={pick('correct')} empty="Nothing is wrong." />}
      {!msg && <Section title="Missing" tone="warn" groups={pick('missing')} empty="Nothing is missing." />}
    </div>
  )
}

function Report() {
  const [sp, setSp] = useSearchParams()
  const [reports, setReports] = useState<CheckReport[] | null>(null)
  const [rows, setRows] = useState<{ id: string; rows: CheckRow[] } | null>(null)
  const [fine, setFine] = useState<FineRow[]>([])
  const [dept, setDept] = useState('All')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    listReports().then((r) => { if (live) setReports(r) }, () => { if (live) { setReports([]); setMsg('The reports could not be read. Please try again.') } })
    listFine().then((r) => { if (live) setFine(r) }, () => undefined)
    return () => { live = false }
  }, [])
  const rep = reports?.find((r) => r.id === sp.get('report')) ?? reports?.[0]
  const id = rep?.id
  useEffect(() => {
    if (!id) return
    let live = true
    reportRows(id).then((r) => { if (live) setRows({ id, rows: r }) }, () => { if (live) { setRows({ id, rows: [] }); setMsg('The list could not be read. Please try again.') } })
    return () => { live = false }
  }, [id])

  const all = useMemo(() => (rows && rows.id === id ? rows.rows : null), [rows, id])
  const open = useMemo(() => (all ?? []).filter((r) => r.state === 'open'), [all])
  const depts = useMemo(() => ['All', ...new Set(groupRows(open).map((g) => g.dept))], [open])
  const on = depts.includes(dept) ? dept : 'All'
  const pick = (grp: CheckRow['grp']) => groupRows(open.filter((r) => r.grp === grp && (on === 'All' || r.dept === on)))

  const say = async (fn: 'rks_check_say_fine' | 'rks_check_undo_fine', args: Record<string, string>) => {
    setMsg('')
    const { error } = await supabase.rpc(fn, args)
    if (error) { setMsg(error.message); return }
    const [r, f] = await Promise.all([id ? reportRows(id).catch(() => null) : null, listFine().catch(() => null)])
    if (r && id) setRows({ id, rows: r })
    if (f) setFine(f)
  }

  if (reports === null) return <Loading rows={6} />
  const n = rep && all ? countsOf(all, rep) : null
  const failed = rep?.status === 'failed'
  return (
    <div className="space-y-4">
      <PageHeader title="Weekly check" subtitle={<span className="inline-flex items-center gap-1.5"><Lock size={12} /> Only you can see this page. A new report comes every Friday night.</span>}
        actions={rep && (
          <>
            <select aria-label="Week" value={rep.id} onChange={(e) => { setMsg(''); setSp({ report: e.target.value }, { replace: true }) }} className="rounded-input border border-border bg-surface px-3 py-2 text-sm text-text max-sm:min-h-[40px]">
              {reports.map((r) => <option key={r.id} value={r.id}>{fmtDate(r.for_day)}</option>)}
            </select>
            <Button disabled={!all || busy || failed} className="max-sm:min-h-[40px]" onClick={() => { setBusy(true); setMsg(''); return downloadWeekly(rep, all ?? []).catch(() => setMsg('The PDF could not be made. Please try again.')).finally(() => setBusy(false)) }}>{busy ? 'Making the PDF…' : 'Download PDF'}</Button>
          </>
        )} />
      {rep && !failed && (
        <InHero><HeroFigures testId="weekly-figures" items={[
          { label: 'To correct', value: n?.correct }, { label: 'Major things missing', value: n?.missing },
          ...(rep.is_first ? [] : [{ label: 'New this week', value: n?.fresh ?? undefined }, { label: 'Corrected or closed', value: n?.fixed, note: 'since last week' }]),
        ]} /></InHero>
      )}
      {msg && <p role="alert" className="rounded-card bg-surface-head px-3 py-2 text-fs-body text-danger">{msg}</p>}
      {!rep ? <Card><EmptyState title="No report yet" hint="The first one comes on Friday night at 22:30." /></Card>
        : failed ? <Card><EmptyState title="This report could not be made" hint={rep.health ?? undefined} /></Card>
        : all === null ? <Loading rows={8} /> : (
          <>
            {depts.length > 2 && <FilterChips options={depts} value={on} onChange={setDept} counts={Object.fromEntries(depts.map((d) => [d, d === 'All' ? open.length : open.filter((r) => r.dept === d).length]))} className="max-sm:[&_button]:min-h-[40px]" />}
            <Section title="Correct now" tone="danger" groups={pick('correct')} rep={rep} empty="Nothing to correct." onFine={(r) => say('rks_check_say_fine', { p_row: r.id })} />
            <Section title="Major things missing" tone="warn" groups={pick('missing')} rep={rep} empty="Nothing major is missing." onFine={(r) => say('rks_check_say_fine', { p_row: r.id })} />
            <Fold title="Corrected or closed since last week" n={n?.fixed ?? 0}>
              {groupRows(all.filter((r) => r.state === 'fixed')).map((g) => (
                <div key={g.rule} className="px-5 py-2.5"><p className="text-fs-body font-semibold text-text">{g.title}</p><p className="text-fs-table text-text-2">{g.rows.map((r, i) => <span key={r.id}>{i > 0 && ', '}{r.link ? <Link to={r.link} className="text-link hover:underline">{r.ref}</Link> : r.ref}</span>)}</p></div>
              ))}
            </Fold>
            <Fold title="Marked as fine" n={fine.length}>
              {fine.map((f) => (
                <div key={f.id} className="flex items-center justify-between gap-3 px-5 py-2.5">
                  <p className="min-w-0 text-fs-table text-text-2"><span className="font-semibold text-text">{f.ref ?? f.title}</span> {f.what} <span className="text-text-muted">· {fmtDate(f.said_at)}</span></p>
                  <Button size="sm" variant="secondary" className="shrink-0 max-sm:min-h-[40px]" onClick={() => say('rks_check_undo_fine', { p_fine: f.id })}>Undo</Button>
                </div>
              ))}
            </Fold>
            {rep.health && <p className="px-1 text-fs-table text-text-muted"><span className="font-semibold text-text-2">System:</span> {rep.health}</p>}
          </>
        )}
    </div>
  )
}

function Section({ title, tone, groups, rep, empty, onFine }: { title: string; tone: 'danger' | 'warn'; groups: CheckGroup[]; rep?: CheckReport; empty: string; onFine?: (r: CheckRow) => Promise<void> }) {
  const n = groups.reduce((a, g) => a + g.rows.length, 0)
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center gap-2.5 px-5 pb-3 pt-4">
        <h2 className="text-fs-section font-semibold text-text">{title}</h2>
        {n > 0 && <span className={`badge-${tone} rounded-badge px-2 py-0.5 text-xs font-semibold`}>{n}</span>}
      </div>
      {n === 0 ? <p className="px-5 pb-5 text-fs-body text-text-muted">{empty}</p> : <div className="divide-y divide-border border-t border-border">{groups.map((g) => <Rule key={g.rule} g={g} rep={rep} onFine={onFine} />)}</div>}
    </Card>
  )
}

function Rule({ g, rep, onFine }: { g: CheckGroup; rep?: CheckReport; onFine?: (r: CheckRow) => Promise<void> }) {
  const [all, setAll] = useState(false)
  return (
    <section className="px-5 py-3.5 lg:grid lg:grid-cols-[300px_minmax(0,1fr)] lg:gap-6">
      <div className="mb-1.5">
        <h3 className="text-fs-body font-semibold text-text">{g.title}{g.rows.length > 1 && <span className="ml-1.5 font-normal text-text-muted">{g.rows.length}</span>}</h3>
        <p className="mt-0.5 text-fs-table text-text-2">{g.fix}</p>
        <p className="mt-0.5 text-fs-table text-text-muted">Usually {g.who}</p>
      </div>
      <div className="min-w-0">
        <ul className="divide-y divide-row-line">
          {(all ? g.rows : g.rows.slice(0, SHOW)).map((r) => {
            const age = rep ? ageText(r, rep) : ''
            return (
              <li key={r.id} className="keep-grid grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-1.5">
                <div className="min-w-0 text-fs-body text-text-2">
                  {r.link ? <Link to={r.link} className="mr-2 inline-block py-0.5 font-semibold text-link hover:underline max-sm:py-1.5">{r.ref}</Link> : <span className="mr-2 font-semibold text-text">{r.ref}</span>}
                  <span className="break-words">{r.what}</span>
                  {age && <span className={`ml-2 whitespace-nowrap text-fs-caption font-semibold ${age === 'New' ? 'text-accent' : 'text-text-muted'}`}>{age === 'New' ? 'New' : `Open ${age}`}</span>}
                </div>
                {onFine && <Button size="sm" variant="ghost" className="shrink-0 whitespace-nowrap max-sm:min-h-[40px]" title="Take it off the list. It comes back only if the value changes." onClick={() => onFine(r)}>This is fine</Button>}
              </li>
            )
          })}
        </ul>
        <MoreRows n={g.rows.length} max={SHOW} all={all} onToggle={() => setAll((v) => !v)} />
      </div>
    </section>
  )
}

function Fold({ title, n, children }: { title: string; n: number; children: React.ReactNode }) {
  if (!n) return null
  return (
    <Card className="overflow-hidden">
      <details>
        <summary className="flex min-h-[44px] cursor-pointer items-center gap-2 px-5 py-2.5 text-fs-body font-semibold text-text">{title}<span className="font-normal text-text-muted">{n}</span></summary>
        <div className="divide-y divide-row-line border-t border-border">{children}</div>
      </details>
    </Card>
  )
}
