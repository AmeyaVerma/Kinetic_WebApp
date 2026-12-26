import { useBackState } from '../../lib/backState'
import { useEffect, useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import type { FfShipment } from '../../lib/types'
import { DateInput } from '../ui/DateInput'
import { BkCard, bkDate, bkDateTime, useIsAdmin } from './ui'
import { SLOTS } from '../../lib/ffDocs'
import { dateMoves } from '../../lib/docFiling'
import { istDay } from '../../lib/dates'

interface Row { at: string; who: string; kind: string; what: string; before: string | null; after: string | null }
const ISO_D = /^\d{4}-\d{2}-\d{2}$/
const ISO_DT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// staff sweep 12 Dec: the server writes lifecycle dates as "12-Dec-2026" and document slots by their key ("HBL_DRAFT version 1");
// both are shown the house way here: dd/mm/yyyy and the document's own name ("HBL draft version 1")
const MON: Record<string, string> = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' }
const ddmmyyyy = (v: string) => v.replace(/\b(\d{1,2})-(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-(\d{4})\b/gi, (_m, d: string, m: string, y: string) => `${d.padStart(2, '0')}/${MON[m.toLowerCase()]}/${y}`)
const SLOT_LABEL = new Map(SLOTS.map((s) => [s.key as string, s.label]))
const slotWords = (v: string) => v.replace(/^([A-Z][A-Z0-9_]+)(?= version \d)/, (k) => SLOT_LABEL.get(k) ?? k.replace(/_/g, ' '))
const show = (v: string | null) => {
  if (v === null || v === '') return null
  if (ISO_D.test(v)) return bkDate(v)
  if (ISO_DT.test(v)) return bkDateTime(v)
  if (UUID.test(v)) return 'a linked record'
  if (v === 'true') return 'Yes'
  if (v === 'false') return 'No'
  return ddmmyyyy(v)
}

/** Lines that end something: what was there is the whole story, with no arrow to a blank. */
const gone = (what: string) => /^(Taken off hold|.*: removed)$/.test(what)

/**
 * 16 History (T3). Written by the server, never edited here. Search, filter by person and by change type. Columns: when, who,
 * what, before, after. Rate changes reach staff as "Changed rates · Admin only" with no figures (the server decides; needs 0625).
 * Until 0625 is applied the tab falls back to the plain-words history (booking fields only, no money).
 */
export function HistoryView({ shipment: f }: { shipment: FfShipment }) {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [fallback, setFallback] = useState(false)
  const [error, setError] = useState('')
  const [q, setQ] = useBackState('history-view.q', '')
  const [who, setWho] = useBackState('history-view.who', '')
  const [kind, setKind] = useBackState('history-view.kind', '')
  const [from, setFrom] = useBackState('history-view.from', '')
  const [to, setTo] = useBackState('history-view.to', '')
  const admin = useIsAdmin()
  // F158: only the vessel dates (POL ETA, POL ETD, POD ETA), with the days each one moved
  const [moves, setMoves] = useState(false)

  useEffect(() => {
    if (!f.dbId) return
    let live = true
    void (async () => {
      const r = await supabase.rpc('rks_booking_history_detail', { p_ff: f.dbId })
      if (!live) return
      // M5 (Siddharth 167): days of credit is Admin only, so staff do not see its changes either
      if (!r.error) { setRows(((r.data as Row[]) ?? []).filter((x) => admin || !/days of credit/i.test(x.what))); return }
      const old = await supabase.rpc('rks_booking_history', { p_ff: f.dbId })
      if (!live) return
      if (old.error) { setError(old.error.message); setRows([]); return }
      setFallback(true)
      setRows(((old.data as { at: string; who: string; what: string }[]) ?? []).map((x) => ({ at: x.at, who: x.who, kind: 'Booking', what: x.what, before: null, after: null })))
    })()
    return () => { live = false }
  }, [f.dbId, admin])

  const people = useMemo(() => [...new Set((rows ?? []).map((r) => r.who))].sort(), [rows])
  const kinds = useMemo(() => [...new Set((rows ?? []).map((r) => r.kind))].sort(), [rows])
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    const day = (at: string) => new Date(at).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
    return (rows ?? []).filter((r) => (!who || r.who === who) && (!kind || r.kind === kind)
      && (!from || day(r.at) >= from) && (!to || day(r.at) <= to)
      && (!t || [r.who, r.what, r.before, r.after].some((x) => (x ?? '').toLowerCase().includes(t))))
  }, [rows, q, who, kind, from, to])
  const moved = useMemo(() => dateMoves(shown, istDay), [shown])
  const allMoved = useMemo(() => dateMoves(rows ?? [], istDay).length, [rows])
  const filtered = !!(q || who || kind || from || to)
  const clear = () => { setQ(''); setWho(''); setKind(''); setFrom(''); setTo('') }

  return (
    <BkCard title="History" tag={rows ? <span className="bk-caption">{moves ? `${moved.length} vessel date changes` : `${shown.length} of ${rows.length}`}</span> : undefined}
      action={!fallback && allMoved > 0 ? <button type="button" className={`bk-btn bk-btn-sm ${moves ? 'bk-btn-primary' : ''}`} aria-pressed={moves} onClick={() => setMoves((v) => !v)} data-testid="history-moves">Vessel dates ({allMoved})</button> : undefined}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="relative min-w-[200px] flex-1 max-sm:basis-full">
          <Search size={13} className="bk-muted pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2" aria-hidden="true" />
          <input className="bk-input !pl-9" placeholder="Search history" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search history" />
        </label>
        <select className="bk-input !w-auto max-sm:!w-[calc(50%-4px)]" value={who} onChange={(e) => setWho(e.target.value)} aria-label="Filter by person">
          <option value="">Everyone</option>
          {people.map((p) => <option key={p}>{p}</option>)}
        </select>
        <select className="bk-input !w-auto max-sm:!w-[calc(50%-4px)]" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Filter by change type">
          <option value="">All changes</option>
          {kinds.map((k) => <option key={k}>{k}</option>)}
        </select>
        {/* Siddharth 82: one search row: words, person, change type, and a from / to date, with Clear when anything is set */}
        <span className="flex items-center gap-1.5 max-sm:w-full">
          <span className="bk-caption">From</span>
          <DateInput value={from} onChange={setFrom} max={to || undefined} className="w-[9.5rem] min-w-0 max-sm:w-auto max-sm:flex-1" aria-label="History from date" />
          <span className="bk-caption">to</span>
          <DateInput value={to} onChange={setTo} min={from || undefined} className="w-[9.5rem] min-w-0 max-sm:w-auto max-sm:flex-1" aria-label="History to date" />
        </span>
        {filtered && <button type="button" className="bk-link text-[12px] font-semibold" onClick={clear}>Clear</button>}
      </div>
      {error ? <p className="bk-danger text-[13px]">{error}</p>
        : rows === null ? <p className="bk-caption">Loading</p>
        : moves && moved.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="bk-table min-w-[36rem]">
              <thead><tr><th>When</th><th>Date</th><th>Before</th><th>After</th><th>Moved</th><th>Who</th></tr></thead>
              <tbody>
                {moved.map((r, i) => (
                  <tr key={`${r.at}-${i}`}>
                    <td className="bk-mono whitespace-nowrap">{bkDateTime(r.at, true)}</td><td className="whitespace-nowrap">{r.what}</td>
                    <td className="bk-mono whitespace-nowrap">{bkDate(r.before)}</td><td className="bk-mono whitespace-nowrap">{bkDate(r.after)}</td>
                    <td className={`whitespace-nowrap font-semibold ${r.days > 0 ? 'bk-danger' : ''}`}>{Math.abs(r.days)} day{Math.abs(r.days) === 1 ? '' : 's'} {r.days > 0 ? 'later' : 'earlier'}</td>
                    <td className="whitespace-nowrap">{r.who}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : shown.length === 0 || moves ? <p className="bk-muted text-[13px]">{rows.length ? 'Nothing matches these filters.' : 'Nothing recorded for this booking yet.'}</p>
        : (
          <>
          {/* on a phone one change under the other: what, from and to, then who and when */}
          <ul className="md:hidden" data-testid="history-lines">
            {shown.map((r, i) => (
              <li key={`${r.at}-${i}`} className="block border-b border-line py-2.5 text-[13px] last:border-0">
                <p className="font-semibold" style={{ color: 'var(--bk-text)' }}>{slotWords(r.what)}</p>
                {(show(r.before) || show(r.after)) && <p className="break-words">{show(r.before) && <><span className="bk-muted">{show(r.before)}</span>{show(r.after) ? ' → ' : gone(r.what) ? '' : ' → blank'}</>}{show(r.after)}</p>}
                <p className="bk-muted">{r.who} · {bkDateTime(r.at, true)}</p>
              </li>
            ))}
          </ul>
          <div className="overflow-x-auto max-md:hidden">
            <table className="bk-table min-w-[44rem]">
              <thead><tr><th>When</th><th>Who</th><th>What</th><th>Before</th><th>After</th></tr></thead>
              <tbody>
                {shown.map((r, i) => (
                  <tr key={`${r.at}-${i}`}>
                    <td className="bk-mono whitespace-nowrap">{bkDateTime(r.at, true)}</td>
                    <td className="whitespace-nowrap">{r.who}</td>
                    <td>{slotWords(r.what)}{!fallback && <span className="bk-caption"> · {r.kind}</span>}</td>
                    <td className="bk-text-2">{show(r.before) ?? <span className="bk-caption">—</span>}</td>
                    <td>{show(r.after) ?? <span className="bk-caption">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      <p className="bk-caption mt-3">{fallback ? 'Booking field changes only, in plain words. The full history (before and after, lifecycle and documents) is not switched on yet.' : 'Recorded automatically. Nobody can edit or delete it.'}</p>
    </BkCard>
  )
}
