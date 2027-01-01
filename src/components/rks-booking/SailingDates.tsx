import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { waveRows } from '../../lib/touches'
import { fmtDate } from '../../lib/dates'
import { bigMoves, dateProblem, daysBetween, type VoyDates } from '../../lib/bookingDates'
import { moveWords } from '../../lib/sailingDates'
import { Modal } from '../ui/Modal'
import { DateInput } from '../ui/DateInput'
import { Skel, todayIst } from './ui'

interface Moves { id: string; ref: string; customer_name: string | null; booking_type: string | null; pol: string | null; pod: string | null; boxes: number; follows: boolean; why: string | null }
type Dates = { polEta: string; polEtd: string; podEta: string }
export type DateChoice = 'one' | 'all'
export interface SailingAsk {
  /** the sailing in the vessel master, or null when the booking's voyage is not in it (then it moves with the freight bookings of the same vessel and voyage, SQL 4071) */
  voyageId: string | null; voyageName: string
  /** the booking the dates are changed in; none in the vessel master, where there is only the voyage */
  ff?: { id: string; ref: string } | null
  /** the dates the person sees now: the booking's, or the voyage's in the vessel master */
  now: Dates
  /** the voyage's dates, where they can differ from the booking's (a booking with its own dates, SQL 4076) */
  onVoyage?: Dates | null
  /** an NVOCC booking keeps no POL ETA of its own (C6) */
  noPolEta?: boolean
  /** dates typed before the question was asked (Save on the booking, the vessel master) */
  typed?: VoyDates
  /** only the answer is wanted; whoever asks saves the dates */
  pick?: boolean
}
const day = (v: string | null | undefined) => String(v ?? '').slice(0, 10)
const sent = (d: Dates) => ({ p_pol_eta: d.polEta || null, p_pol_etd: d.polEtd || null, p_pod_eta: d.podEta || null })
const seenOf = (d: Dates) => ({ pol_eta: d.polEta || null, pol_etd: d.polEtd || null, pod_eta: d.podEta || null })

/** Writes the new dates: for this booking only (SQL 4076), or for every booking with this vessel and voyage. Returns how many bookings changed. */
export async function saveSailing(how: DateChoice, a: { voyageId: string | null; ffId: string | null; to: Dates; now: Dates | null; onVoyage?: Dates | null }): Promise<{ moved: number; error: string | null }> {
  const { data, error } = how === 'one'
    ? await supabase.rpc('change_booking_dates', { p_booking: a.ffId, p_voyage: a.voyageId, ...sent(a.to), p_seen: a.now ? seenOf(a.now) : null })
    : await supabase.rpc('change_sailing_dates', { p_voyage: a.voyageId, p_ff: a.voyageId ? null : a.ffId, ...sent(a.to), p_seen: a.onVoyage ? seenOf(a.onVoyage) : a.now ? seenOf(a.now) : null, p_source: null })
  if (error) return { moved: 0, error: error.message }
  if (Number(data) < 0) return { moved: 0, error: 'Not saved yet: this voyage is waiting for an Admin, so its new dates need approval first. Ask an Admin to approve it in Approvals.' }
  return { moved: Number(data), error: null }
}

/**
 * A vessel's dates changed in one booking (siddharth, 1 Jan 2027): "Change for this booking" or "Change for all bookings with this vessel". The question comes only
 * when other open bookings are on the same vessel and voyage; otherwise Save just saves. No reason is asked; the History keeps who chose what.
 */
export function SailingDates({ ask, onClose, onSaved }: { ask: SailingAsk | null; onClose: () => void; onSaved: (moved: number, how: DateChoice) => void }) {
  const [d, setD] = useState<Dates>({ polEta: '', polEtd: '', podEta: '' })
  const [rows, setRows] = useState<Moves[] | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState<DateChoice | null>(null)
  const asked = useRef<SailingAsk | null>(null), cur = useRef({ onSaved }); cur.current = { onSaved }
  const now = { polEta: day(ask?.now.polEta), polEtd: day(ask?.now.polEtd), podEta: day(ask?.now.podEta) }
  const write = async (a: SailingAsk, how: DateChoice, to: Dates, was: Dates) => {
    if (a.pick) { cur.current.onSaved(0, how); return }
    setBusy(how); setErr('')
    const r = await saveSailing(how, { voyageId: a.voyageId, ffId: a.ff?.id ?? null, to, now: was, onVoyage: a.onVoyage })
    if (asked.current !== a) return
    if (r.error) { setBusy(null); setErr(r.error); return }
    // the new dates run down the bookings they went to, then the window goes
    if (how === 'all') await waveRows([...document.querySelectorAll('[data-testid="sailing-moves"] > li[data-moves]')])
    setBusy(null)
    cur.current.onSaved(r.moved, how)
  }
  useEffect(() => {
    asked.current = ask
    if (!ask) return
    const t = ask.typed, to = { polEta: day(t?.polEta ?? ask.now.polEta), polEtd: day(t?.polEtd ?? ask.now.polEtd), podEta: day(t?.podEta ?? ask.now.podEta) }
    const was = { polEta: day(ask.now.polEta), polEtd: day(ask.now.polEtd), podEta: day(ask.now.podEta) }
    setD(to); setErr(''); setBusy(null); setRows(null)
    void Promise.resolve(ask.voyageId ? supabase.rpc('voyage_moves', { p_voyage: ask.voyageId }) : ask.ff ? supabase.rpc('sailing_moves', { p_ff: ask.ff.id }) : { data: [], error: null }).then(({ data, error }) => {
      if (asked.current !== ask) return
      const list = (data as Moves[] | null) ?? []
      setRows(list)
      if (error) { setErr('The bookings on this vessel could not be read. Close this and try again.'); return }
      // dates typed in a booking that is alone on its vessel: nothing to choose, so it is saved without a window
      const alone = (ask.ff || ask.pick) && !list.some((r) => r.follows && r.id !== ask.ff?.id)
      if (t && alone && !dateProblem(was, to, todayIst()) && !bigMoves(was, to).length) void write(ask, 'all', to, was)
    })
  }, [ask]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!ask) return null
  const keys = (['polEta', 'polEtd', 'podEta'] as const).filter((k) => !(k === 'polEta' && ask.noPolEta)), LABEL = { polEta: 'POL ETA', polEtd: 'POL ETD', podEta: 'POD ETA' }
  const changed = keys.some((k) => d[k] !== now[k])
  const move = (rows ?? []).filter((r) => r.follows), stay = (rows ?? []).filter((r) => !r.follows), others = move.filter((r) => r.id !== ask.ff?.id)
  const wrong = changed ? dateProblem(now, d, todayIst()) : null, big = bigMoves(now, d)
  const inBooking = !!ask.ff || !!ask.pick, two = inBooking && others.length > 0
  const all = move.length + (ask.pick && !ask.ff ? 1 : 0)
  // typed already and not shown yet: it is either saved at once or shown with the two options
  if (ask.typed && !err && (rows === null || (!two && inBooking && !wrong && !big.length))) return null
  const off = !changed || !!busy || rows === null || !!wrong
  const choice = (how: DateChoice, title: string, sub: string) => (
    <button type="button" data-testid={`dates-${how}`} disabled={off} onClick={() => void write(ask, how, d, now)}
      className="flex min-h-[76px] flex-col items-start justify-center gap-1 rounded-card border border-line bg-surface px-4 py-3 text-left transition-colors hover:border-[var(--bk-text)] hover:bg-surface-2 disabled:pointer-events-none disabled:opacity-50">
      <span className="text-[14px] font-semibold" style={{ color: 'var(--bk-text)' }}>{busy === how ? 'Saving…' : title}</span>
      <span className="bk-caption">{sub}</span>
    </button>
  )
  return (
    <Modal open onClose={onClose} title={ask.typed ? 'Change the vessel date' : 'Change sailing dates'} subtitle={[ask.voyageName, ask.ff?.ref].filter(Boolean).join(' · ') || undefined}
      footer={
        <div className="bk flex w-full flex-wrap items-center justify-end gap-2">
          {err && <p className="bk-danger mr-auto text-[13px]" role="alert">{err}</p>}
          <button type="button" className="bk-btn" onClick={onClose} disabled={!!busy}>Cancel</button>
          {!two && <button type="button" className="bk-btn bk-btn-primary" disabled={off} onClick={() => void write(ask, 'all', d, now)} data-testid="sailing-save">{busy ? 'Saving…' : inBooking || !move.length ? 'Save' : `Change ${move.length} booking${move.length === 1 ? '' : 's'}`}</button>}
        </div>
      }>
      <div className="bk space-y-4" data-testid="sailing-dates">
        {ask.typed ? (
          <ul className="space-y-1 text-[13px]" data-testid="sailing-typed">
            {keys.filter((k) => d[k] !== now[k]).map((k) => (
              <li key={k} className="flex flex-wrap items-baseline gap-x-2"><span className="bk-label w-16">{LABEL[k]}</span><span className="bk-text-2">{now[k] ? fmtDate(now[k]) : 'Not set'}</span><span aria-hidden>→</span><b>{d[k] ? fmtDate(d[k]) : 'Not set'}</b>{now[k] && d[k] && <span className="bk-caption">{moveWords(daysBetween(now[k], d[k]))}</span>}</li>
            ))}
          </ul>
        ) : (
          <div className={`grid grid-cols-1 gap-3 ${keys.length === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
            {keys.map((k) => (
              <div key={k} className="min-w-0">
                <p className="bk-label mb-1">{LABEL[k]}</p>
                <DateInput aria-label={LABEL[k]} value={d[k]} onChange={(v) => { setErr(''); setD((x) => ({ ...x, [k]: v })) }} />
                <p className="bk-caption mt-0.5">{now[k] ? `Now ${fmtDate(now[k])}` : 'Not set now'}{now[k] && d[k] && d[k] !== now[k] ? <b className="bk-warning"> · {moveWords(daysBetween(now[k], d[k]))}</b> : ''}</p>
              </div>
            ))}
          </div>
        )}
        {wrong && <p className="bk-note bk-note-danger">{wrong}</p>}
        {!wrong && big.length > 0 && <p className="bk-note bk-note-warn">Please check: {big.join(', ')}. That is more than three weeks.</p>}
        {rows === null && <Skel h={76} />}
        {two && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {choice('one', 'Change for this booking', `Only ${ask.ff?.ref ?? 'the new booking'}. The others keep their dates.`)}
            {choice('all', 'Change for all bookings with this vessel', `All ${all} bookings show the new dates.`)}
          </div>
        )}
        {(two || (!inBooking && move.length > 0)) && (
          <ul className="max-h-44 overflow-y-auto rounded-btn border border-line" data-testid="sailing-moves">
            {[...move, ...(inBooking ? [] : stay)].map((r) => (
              <li key={r.id} data-moves={r.follows ? '' : undefined} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-line px-3 py-1.5 text-[13px] last:border-0">
                <span data-flip="" className="bk-mono inline-block font-semibold">{r.ref}</span>
                <span className="bk-text-2 min-w-0 flex-1 basis-40 truncate">{r.id === ask.ff?.id ? 'This booking' : [r.customer_name, r.booking_type?.startsWith('NVOCC') ? r.booking_type : '', r.pod].filter(Boolean).join(' · ')}</span>
                {!r.follows && <span className="bk-caption">{r.why}: keeps its own dates</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  )
}

/** The dates of a voyage as they are now, for the window. */
export async function voyageNow(voyageId: string): Promise<SailingAsk['now'] | null> {
  const { data } = await supabase.from('vessel_voyages').select('pol_eta, pol_etd, pod_eta').eq('id', voyageId).maybeSingle()
  const v = data as { pol_eta: string | null; pol_etd: string | null; pod_eta: string | null } | null
  return v ? { polEta: day(v.pol_eta), polEtd: day(v.pol_etd), podEta: day(v.pod_eta) } : null
}

/** Asks for the change and waits. askSailing saves it and gives the number of bookings changed; pickSailing only gives the answer ('all' when there is nobody to ask about). null when the person cancels. */
export function useSailingDates(): { node: React.ReactNode; askSailing: (a: SailingAsk) => Promise<number | null>; pickSailing: (a: SailingAsk) => Promise<DateChoice | null> } {
  const [ask, setAsk] = useState<SailingAsk | null>(null)
  const done = useRef<((v: { moved: number; how: DateChoice } | null) => void) | null>(null)
  const open = useCallback((a: SailingAsk) => new Promise<{ moved: number; how: DateChoice } | null>((res) => { done.current?.(null); done.current = res; setAsk(a) }), [])
  const askSailing = useCallback((a: SailingAsk) => open(a).then((r) => (r ? r.moved : null)), [open])
  const pickSailing = useCallback((a: SailingAsk) => open({ ...a, pick: true }).then((r) => r?.how ?? null), [open])
  const end = useCallback((v: { moved: number; how: DateChoice } | null) => { setAsk(null); done.current?.(v); done.current = null }, [])
  return { askSailing, pickSailing, node: <SailingDates ask={ask} onClose={() => end(null)} onSaved={(moved, how) => end({ moved, how })} /> }
}
