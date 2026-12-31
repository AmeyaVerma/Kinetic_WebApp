import { useBackState } from '../../../lib/backState'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ExternalLink, Upload } from 'lucide-react'
import { Card } from '../../ui/Card'
import { Button } from '../../ui/Button'
import { Pill } from '../../ui/Pill'
import { Select, TextInput } from '../../ui/Field'
import { DateInput } from '../../ui/DateInput'
import { FilterChips } from '../../ui/FilterChips'
import { Loading } from '../../ui/Loading'
import { EmptyState } from '../../ui/EmptyState'
import { fmtDay } from '../../ui/format'
import { openInTab } from '../../../lib/openFile'
import {
  NO_DUES_CHASE_DAYS, NO_DUES_EVENT, NO_DUES_TONE, fetchNoDuesList, fetchNoDuesYears, markNoDues, noDuesFileUrl, receiveNoDues,
  type NoDuesRow, type NoDuesYear,
} from '../../../lib/noDues'
import { useFinanceAccess } from './financeAccess'
import { isFx } from './fxFinance'
import { useExit } from '../../ui/motionKit'

/**
 * Finance > No-dues certificates (19 Dec 2026, Siddharth change 3; SQL 1550). One list per financial year: every customer with a
 * sales invoice and every vendor with a bill dated in that year. Each party is Not asked, Asked on mail (date and who) or Received
 * (the certificate uploaded). Nothing is mailed from here: Finance mails the party and then marks it Asked on mail. A party asked
 * 15 days ago and still not Received comes back on the bell every week.
 */
const FILTERS = ['All', 'Not asked yet', 'Asked on mail', `Waiting ${NO_DUES_CHASE_DAYS}+ days`, 'Received'] as const
type Filter = (typeof FILTERS)[number]

const todayIso = () => {
  const d = new Date(Date.now() + 5.5 * 3600_000)
  return d.toISOString().slice(0, 10)
}

/** The year to open: the one asked for, else the year that just ended while anyone in it is not asked, else this year. */
function pickYear(years: NoDuesYear[], asked: string | null): string {
  if (asked && years.some((y) => y.fyCode === asked)) return asked
  const ended = years.find((y) => y.ended && y.parties > 0)
  if (ended && ended.notAsked > 0) return ended.fyCode
  return years[0]?.fyCode ?? ''
}

export function NoDues() {
  const a = useFinanceAccess()
  const canUse = a.use('fin.no_dues')
  const [params, setParams] = useSearchParams()
  const [years, setYears] = useState<NoDuesYear[] | null>(null)
  const [fy, setFy] = useBackState('no-dues.fy', '')
  const [rows, setRows] = useState<NoDuesRow[] | null>(null)
  const [error, setError] = useState('')
  const [msg, setMsg] = useState('')
  const [filter, setFilter] = useBackState<Filter>('no-dues.filter', () => (params.get('show') === 'not-asked' ? 'Not asked yet' : 'All'))
  const [q, setQ] = useBackState('no-dues.q', '')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  // RKS motion 68: the bulk bar slides up when the first party is picked and back down when the picks are cleared
  const bulkBar = useExit(picked.size > 0, 200)
  const lastPicked = useRef(0)
  if (picked.size > 0) lastPicked.current = picked.size
  const [askOn, setAskOn] = useState(todayIso())

  const loadYears = useCallback(async () => {
    try {
      const ys = await fetchNoDuesYears()
      setYears(ys)
      setFy((cur) => cur || pickYear(ys, params.get('fy')))
    } catch (e) { setError((e as Error).message) }
  }, [params])
  const loadRows = useCallback(async () => {
    if (!fy) return
    try { setRows(await fetchNoDuesList(fy)) } catch (e) { setError((e as Error).message) }
  }, [fy])
  useEffect(() => { void loadYears() }, [loadYears])
  useEffect(() => { setRows(null); setPicked(new Set()); void loadRows() }, [loadRows])
  useEffect(() => {
    const again = () => { void loadYears(); void loadRows() }
    window.addEventListener(NO_DUES_EVENT, again)
    return () => window.removeEventListener(NO_DUES_EVENT, again)
  }, [loadYears, loadRows])

  const changeFy = (v: string) => {
    setFy(v)
    const next = new URLSearchParams(params)
    next.set('fy', v)
    setParams(next, { replace: true })
  }

  const year = years?.find((y) => y.fyCode === fy)
  const counts = useMemo(() => {
    const r = rows ?? []
    return {
      All: r.length,
      'Not asked yet': r.filter((x) => x.status === 'Not asked').length,
      'Asked on mail': r.filter((x) => x.status === 'Asked on mail').length,
      [`Waiting ${NO_DUES_CHASE_DAYS}+ days`]: r.filter((x) => x.chase).length,
      Received: r.filter((x) => x.status === 'Received').length,
    } as Record<Filter, number>
  }, [rows])
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return (rows ?? []).filter((r) => {
      if (filter === 'Not asked yet' && r.status !== 'Not asked') return false
      if (filter === 'Asked on mail' && r.status !== 'Asked on mail') return false
      if (filter === 'Received' && r.status !== 'Received') return false
      if (filter.startsWith('Waiting') && !r.chase) return false
      return !needle || r.name.toLowerCase().includes(needle)
    })
  }, [rows, filter, q])

  const pickable = shown.filter((r) => r.status !== 'Received')
  const allPicked = pickable.length > 0 && pickable.every((r) => picked.has(r.key))
  const togglePick = (key: string) => setPicked((cur) => { const n = new Set(cur); if (n.has(key)) n.delete(key); else n.add(key); return n })
  const pickAll = () => setPicked(allPicked ? new Set() : new Set(pickable.map((r) => r.key)))

  const done = async (err: string | null, ok: string) => {
    if (err) { setError(err); setMsg(''); return }
    setError(''); setMsg(ok); setPicked(new Set())
    await Promise.all([loadRows(), loadYears()])
  }
  const askPicked = async () => {
    const keys = [...picked]
    await done(await markNoDues(fy, keys, 'asked', askOn), `${keys.length} ${keys.length === 1 ? 'party' : 'parties'} marked Asked on mail on ${fmtDay(askOn)}.`)
  }

  if (error && !years) return <p role="alert" className="text-sm text-er">{error}</p>
  if (!years) return <div className="py-10"><Loading /></div>

  return (
    <div className="space-y-4" data-testid="finance-no-dues">
      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-[13px] font-medium text-text">
            Financial year
            <Select aria-label="Financial year" value={fy} onChange={(e) => changeFy(e.target.value)} className="!w-auto !py-1.5 text-[13px]">
              {years.map((y) => <option key={y.fyCode} value={y.fyCode}>{y.label}{y.ended ? '' : ' (running)'}</option>)}
            </Select>
          </label>
          {year && (
            <div className="flex flex-wrap gap-2 text-[12px]">
              <Pill tone="nu">{year.parties} parties</Pill>
              <Pill tone={year.notAsked ? 'er' : 'nu'}>{year.notAsked} not asked</Pill>
              <Pill tone="wa">{year.asked} asked on mail</Pill>
              {year.chase > 0 && <Pill tone="er">{year.chase} waiting {NO_DUES_CHASE_DAYS}+ days</Pill>}
              <Pill tone="ok">{year.received} received</Pill>
            </div>
          )}
        </div>
        <p className="mt-2 text-[12px] text-text-muted">
          Every customer with a sales invoice and every vendor with a bill dated in {year?.label ?? 'the year'}. A new list starts on 1 April.
          Nothing is mailed from here: mail the party yourself, then mark it Asked on mail. {isFx() ? `A party asked ${NO_DUES_CHASE_DAYS} days ago and not yet received turns red here.` : `A party asked ${NO_DUES_CHASE_DAYS} days ago and not yet received comes back on the bell every week.`}
        </p>
      </Card>

      <div className="flex flex-wrap items-center gap-3">
        <FilterChips options={FILTERS} value={filter} onChange={setFilter} counts={counts} />
        <TextInput aria-label="Search party" placeholder="Search party" value={q} onChange={(e) => setQ(e.target.value)} className="!w-56 !py-1.5 text-[13px]" />
      </div>

      {canUse && bulkBar.show && (
        <Card className={`flex flex-wrap items-center gap-3 p-3 ${bulkBar.closing ? 'm-x-selbar' : 'm-selbar-in'}`} data-testid="no-dues-bulk" aria-hidden={bulkBar.closing || undefined}>
          <span className="text-[13px] font-medium text-text">{bulkBar.closing ? lastPicked.current : picked.size} picked</span>
          <label className="flex items-center gap-2 text-[12px] text-text-2">Mailed on
            <DateInput aria-label="Mailed on" value={askOn} onChange={(v) => v && setAskOn(v)} max={todayIso()} className="w-[9.5rem]" />
          </label>
          <Button size="sm" onClick={askPicked}>Mark asked on mail</Button>
          <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())}>Clear</Button>
        </Card>
      )}
      {error && <p role="alert" className="text-sm text-er">{error}</p>}
      {msg && <p role="status" className="text-sm text-ok">{msg}</p>}

      <Card className="overflow-x-auto">
        {!rows ? <div className="py-10"><Loading /></div> : shown.length === 0 ? (
          <EmptyState title={rows.length === 0 ? `No customer or vendor has an invoice or bill in ${year?.label ?? 'this year'} yet.` : 'No party matches this filter.'} />
        ) : (
          <table className="w-full text-[13px]">
            <thead className="bg-surface-head text-left text-[11.5px] uppercase tracking-wide text-text-muted">
              <tr>
                {canUse && <th className="w-8 px-3 py-2"><input type="checkbox" aria-label="Pick every party not yet received" checked={allPicked} onChange={pickAll} disabled={!pickable.length} /></th>}
                <th className="px-3 py-2">Party</th>
                <th className="px-3 py-2">Is a</th>
                <th className="px-3 py-2 text-right">Invoices / bills</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Asked on mail</th>
                <th className="px-3 py-2">Received</th>
                {canUse && <th className="px-3 py-2 text-right">Do</th>}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => <NoDuesLine key={r.key} r={r} fy={fy} canUse={canUse} picked={picked.has(r.key)} onPick={() => togglePick(r.key)} onDone={done} />)}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  )
}

function NoDuesLine({ r, fy, canUse, picked, onPick, onDone }: {
  r: NoDuesRow; fy: string; canUse: boolean; picked: boolean; onPick: () => void; onDone: (err: string | null, ok: string) => Promise<void>
}) {
  const file = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const upload = async (f: File) => {
    setBusy(true)
    const err = await receiveNoDues(fy, r.key, f)
    setBusy(false)
    await onDone(err, `${r.name}: certificate uploaded, marked Received.`)
  }
  const ask = async () => onDone(await markNoDues(fy, [r.key], 'asked'), `${r.name}: marked Asked on mail today.`)
  const reset = async () => {
    if (!window.confirm(`Put ${r.name} back to Not asked for this year? ${r.status === 'Received' ? 'The certificate stays stored but is no longer shown here.' : ''}`)) return
    await onDone(await markNoDues(fy, [r.key], 'reset'), `${r.name}: back to Not asked.`)
  }
  return (
    <tr className={`border-t border-border ${r.chase ? 'bg-ers/40' : ''}`} data-testid="no-dues-row">
      {canUse && <td className="px-3 py-2">{r.status !== 'Received' && <input type="checkbox" aria-label={`Pick ${r.name}`} checked={picked} onChange={onPick} />}</td>}
      <td className="px-3 py-2 font-medium text-text">
        {r.partyId ? <Link to={`/customers/${r.partyId}`} className="hover:text-accent hover:underline">{r.name}</Link> : r.name}
        {!r.partyId && !isFx() && <span className="ml-1.5 text-[11px] font-normal text-text-muted">(not in parties)</span>}
      </td>
      <td className="px-3 py-2 text-text-2">{r.side}</td>
      <td className="px-3 py-2 text-right tabular-nums text-text-2">{r.invoices} / {r.bills}</td>
      <td className="px-3 py-2"><Pill tone={r.chase ? 'er' : NO_DUES_TONE[r.status]}>{r.status}</Pill></td>
      <td className="px-3 py-2 text-text-2">
        {r.askedOn ? <>{fmtDay(r.askedOn)}{r.askedBy ? ` · ${r.askedBy}` : ''}{r.status === 'Asked on mail' && r.daysWaiting != null && <span className={r.chase ? ' font-semibold text-er' : ' text-text-muted'}> · {r.daysWaiting} {r.daysWaiting === 1 ? 'day' : 'days'} ago</span>}</> : <span className="text-text-muted">-</span>}
      </td>
      <td className="px-3 py-2 text-text-2">
        {r.status === 'Received' ? (
          <span className="inline-flex flex-wrap items-center gap-1">
            {r.receivedOn ? fmtDay(r.receivedOn) : ''}{r.receivedBy ? ` · ${r.receivedBy}` : ''}
            {r.filePath && <button type="button" className="inline-flex items-center gap-1 text-accent hover:underline" onClick={() => void openInTab(() => noDuesFileUrl(r.filePath!))}>{r.fileName || 'Certificate'}<ExternalLink size={11} /></button>}
          </span>
        ) : <span className="text-text-muted">-</span>}
      </td>
      {canUse && (
        <td className="whitespace-nowrap px-3 py-2 text-right">
          <input ref={file} type="file" accept=".pdf,.jpg,.jpeg,.png,.docx,.xlsx" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f) }} />
          <span className="inline-flex gap-1.5">
            {r.status === 'Not asked' && <Button size="sm" variant="secondary" onClick={ask}>Asked today</Button>}
            {r.status !== 'Received' && <Button size="sm" variant="secondary" disabled={busy} onClick={() => file.current?.click()}><Upload size={12} className="mr-1 inline" />Received</Button>}
            {r.status !== 'Not asked' && <Button size="sm" variant="ghost" onClick={reset}>Reset</Button>}
          </span>
        </td>
      )}
    </tr>
  )
}
