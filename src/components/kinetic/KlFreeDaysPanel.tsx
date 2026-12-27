import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { clockLabel, FREE_CLOCKS, freeSrcText, type FreeClock, type FreeDays, type FreeNum, type FreeRow } from '../../lib/klFreeDays'
import type { KlBooking } from '../../lib/klBoxes'
import { useDataStore } from '../../store/useDataStore'
import { Button } from '../ui/Button'
import { KlPill } from './KlPill'

/** Reads a booking's three free days by container type (SQL 3571). `version` reads it again. */
export function useKlFreeDays(bookingId: string | undefined, version = 0) {
  const [f, setF] = useState<FreeDays | null>(null), [error, setError] = useState('')
  const load = useCallback(async () => {
    if (!bookingId) return
    const { data, error: e } = await supabase.rpc('kl_free_days', { p_booking: bookingId })
    if (e) setError(e.message); else { setError(''); setF(data as FreeDays | null) }
  }, [bookingId])
  useEffect(() => { void load() }, [load, version])
  return { f, error, load }
}

const LINK = 'min-h-6 text-left text-[13px] font-semibold text-link hover:underline max-md:min-h-10'
const NONE: FreeNum = { d: null, s: 'none' }
const clocksOf = (f: FreeDays): FreeClock[] => FREE_CLOCKS.map((c) => c.key).filter((c) => c !== 'p' || f.direction === 'Export')

/** The three free days of each container type on the booking, each typed over on its own, and beside them the line's free days to us. */
export function KlFreeDaysPanel({ b, canEdit, onSaved }: { b: KlBooking; canEdit: boolean; onSaved: () => void }) {
  const { f, error, load } = useKlFreeDays(b.id)
  const refreshBooking = useDataStore((s) => s.refreshBooking)
  const [typed, setTyped] = useState<Record<string, string> | null>(null)
  const [line, setLine] = useState('')
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const btn = useRef<HTMLButtonElement>(null), wasOpen = useRef(false), open = typed !== null
  useEffect(() => { if (wasOpen.current && !open) btn.current?.focus(); wasOpen.current = open }, [open]) // closing gives the focus back to the button
  if (error) return <p role="alert" className="border-t border-border px-5 py-3 text-[13px] text-danger">The free days could not be read: {error}</p>
  if (!f) return <p className="border-t border-border px-5 py-3 text-[13px] text-text-muted" aria-busy="true">Reading the free days…</p>
  const clocks = clocksOf(f), billed: FreeClock = f.direction === 'Export' ? 'p' : 't'
  const num = (r: FreeRow, c: FreeClock) => r[c] ?? NONE
  const toCheck = f.rows.some((r) => num(r, billed).s === 'form')
  const start = () => {
    setTyped(Object.fromEntries(f.rows.flatMap((r) => clocks.map((c) => [`${r.key}|${c}`, num(r, c).d === null ? '' : String(num(r, c).d)]))))
    setLine(f.line === null ? '' : String(f.line)); setErr('')
  }
  const close = () => setTyped(null)
  const save = async () => {
    if (!typed) return
    const wrong = Object.values(typed).some((v) => v.trim() && (!/^\d{1,3}$/.test(v.trim()) || +v > 120))
    if (wrong) { setErr('Free days are whole numbers from 0 to 120.'); return }
    if (line.trim() && (!/^\d{1,3}$/.test(line.trim()) || +line > 120)) { setErr('The line’s free days are from 0 to 120, or leave it blank.'); return }
    // sent: what was changed, and on an old booking every number on the screen, because saving is the check
    const rows = f.rows.flatMap((r) => clocks.flatMap((c) => {
      const was = num(r, c), v = typed[`${r.key}|${c}`].trim(), d = v === '' ? null : +v
      return d === was.d && !(was.s === 'form' && d !== null) ? [] : [{ key: r.key, clock: c, d, was: was.d === null ? null : String(was.d) }]
    }))
    const newLine = line.trim() ? +line : null
    if (!rows.length && newLine === f.line) { close(); return }
    setBusy(true); setErr('')
    const { error: e } = await supabase.rpc('kl_free_days_set', { p_booking: b.id, p_rows: rows, p_line: newLine, p_set_line: newLine !== f.line })
    setBusy(false)
    if (e) { setErr(e.message); return }
    await load(); void refreshBooking(b.id); onSaved(); close()
  }
  const input = 'bk-input !h-10 !w-24'
  return (
    <div className="border-t border-border px-5 py-3 text-[13px]" data-testid="kl-free-days">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
        <h3 className="text-[13px] font-semibold text-text">Free days</h3>
        {canEdit && !typed && f.rows.length > 0 && <button ref={btn} type="button" className={LINK} onClick={start} data-testid="kl-free-edit">{toCheck ? 'Check them' : 'Change'}</button>}
      </div>
      {!f.rows.length && <p className="mt-1 text-text-muted">No container type is on the booking yet, so there are no free days to show.</p>}
      {!typed && f.rows.length > 0 && (
        <dl className="mt-1.5 space-y-2">
          {f.rows.map((r) => (
            <div key={r.key} className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
              <dt className="w-24 shrink-0 font-semibold text-text max-md:w-full">{r.label}</dt>
              {clocks.map((c) => { const v = num(r, c); return (
                <dd key={c} className="min-w-0 text-text-2">{clockLabel(c, f.pol)}:{' '}
                  {v.d === null ? <span className={c === 'o' ? 'text-text-muted' : 'font-medium text-warning'}>{freeSrcText(v, r.label, c === 'o' ? f.pol : null)}</span>
                    : <><b className="font-semibold text-text">{v.d}</b> {v.s === 'form' ? <KlPill tone="amber">Not checked</KlPill> : <span className="text-text-muted">{freeSrcText(v, r.label)}</span>}</>}
                </dd>) })}
            </div>
          ))}
          {!b.imp ? null : <div className="flex flex-wrap items-baseline gap-x-6"><dt className="font-semibold text-text">Line’s free days to us</dt><dd className="text-text-2">{f.line ?? 'none'}</dd></div>}
        </dl>
      )}
      {toCheck && !typed && <p className="mt-1.5 text-[12px] text-text-muted">This booking was made before the standard free days, and it holds one number for every container. Until somebody checks it, no detention is billed and the customer is not told a last day.</p>}
      {typed && (
        <form className="mt-2 space-y-3" onSubmit={(e) => { e.preventDefault(); void save() }} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); close() } }}>
          {f.rows.map((r, i) => (
            <fieldset key={r.key} className="flex flex-wrap items-end gap-3">
              <legend className="mb-1 text-[13px] font-semibold text-text">{r.label}</legend>
              {clocks.map((c, j) => (
                <label key={c} className="text-[12px] font-medium text-text-2">{clockLabel(c, f.pol)}
                  <input autoFocus={i === 0 && j === 0} inputMode="numeric" className={`${input} mt-1 block`} value={typed[`${r.key}|${c}`]} aria-label={`${r.label}, ${clockLabel(c, f.pol)}`}
                    aria-invalid={!!err || undefined} aria-describedby={err ? 'kl-free-err' : 'kl-free-hint'} onChange={(e) => setTyped({ ...typed, [`${r.key}|${c}`]: e.target.value })} /></label>
              ))}
            </fieldset>
          ))}
          {b.imp && <label className="block text-[12px] font-medium text-text-2">Free days the line gives us (blank for our own container)<input inputMode="numeric" className={`${input} mt-1 block`} value={line} onChange={(e) => setLine(e.target.value)} /></label>}
          <p id="kl-free-hint" className="text-[12px] text-text-muted">Days are calendar days, the first day included. Leave a box empty to use the standard.</p>
          {err && <p id="kl-free-err" role="alert" className="text-[13px] font-medium text-danger">{err}</p>}
          <div className="flex flex-wrap gap-2"><Button type="submit" disabled={busy} className="max-md:min-h-10">{busy ? 'Saving…' : toCheck ? 'These are right' : 'Save'}</Button>
            <Button type="button" variant="ghost" className="max-md:min-h-10" onClick={close}>Cancel</Button></div>
        </form>
      )}
    </div>
  )
}
