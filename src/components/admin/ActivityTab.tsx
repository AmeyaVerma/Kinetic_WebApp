import { useBackState } from '../../lib/backState'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { FileSpreadsheet, Search } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { groupActivity, readable, type ActivityRow } from '../../lib/activity'
import { downloadXlsx, sheetBrand } from '../../lib/dsrDownload'
import { useFeature } from '../../lib/features'
import { useCompanyKind } from '../../lib/company'
import { useAuthStore } from '../../store/useAuthStore'
import { Card, CardHeader } from '../ui/Card'
import { AdminOnlyTag } from '../ui/AdminOnlyTag'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { DateInput } from '../ui/DateInput'
import { Select, TextInput } from '../ui/Field'
import { Loading } from '../ui/Loading'
import { fmtDayTime } from '../ui/format'

const KINDS: [string, string][] = [['', 'All changes'], ['booking', 'Bookings and rates'], ['containers', 'Containers'], ['documents', 'Documents'], ['invoices', 'Invoices and payments'], ['customers', 'Customers'], ['rights', 'People and rights'], ['other', 'Everything else']]

/**
 * Settings > Logs > Activity (RKS audit F66): who changed what, from what to what, on which booking or invoice, with a filter by person. One pair of dates for the list and
 * its Excel. Read from the change history the database keeps by itself (rks_activity, SQL 3391); Admins only, there and here.
 */
export function ActivityTab() {
  const co = useCompanyKind(), nv = useFeature('nv_history') && co === 'kinetic' // C7: NVOCC records are in the list too
  const [rows, setRows] = useState<ActivityRow[]>([])
  const [more, setMore] = useState<string | null>(null)
  const [people, setPeople] = useState<{ user_id: string; name: string }[]>([])
  const [who, setWho] = useBackState('activity-tab.who', '')
  const [kind, setKind] = useBackState('activity-tab.kind', '')
  const [from, setFrom] = useBackState('activity-tab.from', '')
  const [to, setTo] = useBackState('activity-tab.to', '')
  const [typed, setTyped] = useState('')
  const [find, setFind] = useState('')
  const [auto, setAuto] = useState(false)
  const [busy, setBusy] = useState(true)
  const [err, setErr] = useState('')
  const company = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId))?.name ?? 'RKS Global Logistics'
  useEffect(() => { void Promise.resolve(supabase.rpc('access_people')).then(({ data }) => setPeople(((data as { user_id: string; name: string }[] | null) ?? []).filter((p) => p.name)), () => undefined) }, [])
  useEffect(() => { const t = setTimeout(() => setFind(typed.trim()), 350); return () => clearTimeout(t) }, [typed])

  const read = useCallback(async (before: string | null, limit: number) => {
    const { data, error } = await supabase.rpc('rks_activity', { p_from: from || null, p_to: to || null, p_who: who || null, p_kind: kind || null, p_find: find || null, p_auto: auto, p_before: before, p_limit: limit })
    if (error) throw new Error(error.message)
    const all = (data as ActivityRow[] | null) ?? []
    return { list: all.filter((r) => r.kind !== 'more'), next: all.find((r) => r.kind === 'more')?.at ?? null }
  }, [from, to, who, kind, find, auto])
  useEffect(() => {
    let live = true
    setBusy(true); setErr('')
    void read(null, 100).then((x) => { if (live) { setRows(x.list); setMore(x.next); setBusy(false) } }, (e: Error) => { if (live) { setErr(e.message); setRows([]); setMore(null); setBusy(false) } })
    return () => { live = false }
  }, [read])
  const older = async () => {
    if (!more) return
    setBusy(true)
    try { const x = await read(more, 100); setRows((r) => [...r, ...x.list]); setMore(x.next) } catch (e) { setErr((e as Error).message) }
    setBusy(false)
  }
  const groups = useMemo(() => groupActivity(rows), [rows])
  const any = !!(who || kind || from || to || typed || auto)
  const exportIt = async () => {
    const why = await downloadXlsx({
      ...sheetBrand(company), title: 'Activity', heading: ['Activity', `${rows.length} changes shown`], noGroups: true,
      subtitle: [who ? `Person: ${people.find((p) => p.user_id === who)?.name ?? ''}` : '', kind ? `Kind: ${KINDS.find(([k]) => k === kind)?.[1]}` : '', find ? `Search: ${find}` : '', from || to ? `From ${readable(from) || 'the start'} to ${readable(to) || 'today'}` : ''].filter(Boolean),
      cols: ['When', 'Who', 'What was changed on', 'Kind', 'Change', 'From', 'To'].map((label) => ({ label, group: '' })),
      rows: groups.flatMap((g) => g.lines.map((l) => [fmtDayTime(g.at), g.who, g.ref ?? '', g.kind, l.what, readable(l.before), readable(l.after)])),
    }, 'Activity')
    if (why) setErr(why)
  }
  return (
    <Card data-testid="activity">
      <CardHeader title="Activity" tag={<AdminOnlyTag />} action={<Button size="sm" variant="secondary" disabled={!rows.length} onClick={() => void exportIt()}><FileSpreadsheet size={14} /> Excel</Button>} />
      <div className="space-y-3 px-5 pb-5">
        <div className="flex flex-wrap items-end gap-2" data-testid="activity-filters">
          <label className="relative block min-w-0 flex-1 basis-56"><Search size={15} className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-text-muted" aria-hidden="true" />
            <TextInput className="!pl-9" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={nv ? 'Booking, invoice, House BL or container' : 'Booking or invoice number'} aria-label={nv ? 'Booking, invoice, House BL or container' : 'Booking or invoice number'} /></label>
          <span className="w-44 max-sm:w-[calc(50%-4px)]"><Select aria-label="Person" value={who} onChange={(e) => setWho(e.target.value)}><option value="">Everyone</option>{people.map((p) => <option key={p.user_id} value={p.user_id}>{p.name}</option>)}</Select></span>
          <span className="w-48 max-sm:w-[calc(50%-4px)]"><Select aria-label="Kind of change" value={kind} onChange={(e) => setKind(e.target.value)}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></span>
          <span className="flex items-center gap-1.5 max-sm:w-full"><span className="text-[13px] text-text-muted">From</span><DateInput value={from} onChange={setFrom} max={to || undefined} className="w-36 min-w-0 max-sm:w-auto max-sm:flex-1" aria-label="From date" /><span className="text-[13px] text-text-muted">to</span><DateInput value={to} onChange={setTo} min={from || undefined} className="w-36 min-w-0 max-sm:w-auto max-sm:flex-1" aria-label="To date" /></span>
          <label className="inline-flex min-h-9 items-center gap-1.5 text-[13px] text-text"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />Also what the ERP did by itself</label>
          {any && <Button size="sm" variant="ghost" onClick={() => { setWho(''); setKind(''); setFrom(''); setTo(''); setTyped(''); setAuto(false) }}>Clear</Button>}
        </div>
        {err && <p className="text-[13px] text-danger" role="alert">{err}</p>}
        {!groups.length && (busy ? <Loading /> : !err && <p className="py-6 text-[13px] text-text-muted">{any ? 'No change matches. Try other dates, or clear the filters.' : 'No changes yet.'}</p>)}
        <ul className="divide-y divide-row-line" data-testid="activity-list">
          {groups.map((g) => (
            <li key={g.id} className="!grid grid-cols-1 gap-x-5 gap-y-1 py-3 md:grid-cols-[9.5rem_10rem_minmax(0,1fr)]">
              <p className="text-[13px] tabular-nums text-text-muted">{fmtDayTime(g.at)}</p>
              <p className="text-[13px] font-semibold text-text">{g.who}</p>
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 text-[13px]"><Chip variant="booked">{g.kind}</Chip>{g.ref && (g.link ? <Link to={g.link} className="font-semibold text-link hover:underline">{g.ref}</Link> : <span className="font-semibold text-text">{g.ref}</span>)}</p>
                {g.lines.map((l, i) => (
                  <p key={i} className="mt-0.5 break-words text-[13px] text-text">{l.what}{(l.before || l.after) && <span className="text-text-2">: {l.before ? <><span className="text-text-muted">{readable(l.before)}</span> {l.after ? '→ ' : /^(Taken off hold|.*removed)$/.test(l.what) ? '' : '→ blank'}</> : ''}{l.after ? readable(l.after) : ''}</span>}</p>
                ))}
              </div>
            </li>
          ))}
        </ul>
        {more && <Button size="sm" variant="secondary" disabled={busy} onClick={() => void older()}>{busy ? 'Reading…' : 'Show older changes'}</Button>}
      </div>
    </Card>
  )
}
