import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { waveRows } from '../../lib/touches'
import { fmtDate } from '../../lib/dates'
import { bigMoves, dateProblem, daysBetween, type VoyDates } from '../../lib/bookingDates'
import { DATE_SOURCES, moveWords, sourceProblem } from '../../lib/sailingDates'
import { Modal } from '../ui/Modal'
import { DateInput } from '../ui/DateInput'
import { Chip, Skel, todayIst } from './ui'

interface Moves { id: string; ref: string; customer_name: string | null; booking_type: string | null; pol: string | null; pod: string | null; boxes: number; follows: boolean; why: string | null }
export interface SailingAsk {
  /** the sailing in the vessel master, or null when the booking's voyage is not in it (then it moves with the freight bookings of the same vessel and voyage, SQL 4071) */
  voyageId: string | null; voyageName: string
  ff?: { id: string; ref: string } | null
  now: { polEta: string; polEtd: string; podEta: string }
  /** an NVOCC booking keeps no POL ETA of its own (C6) */
  noPolEta?: boolean
  /** dates typed before the question was asked (Save on the booking, the vessel master) */
  typed?: VoyDates
}
const day = (v: string | null | undefined) => String(v ?? '').slice(0, 10)

/**
 * "Change sailing dates" (RKS audit F171): the dates once, the bookings they move, and where the new dates came from. Every place at RKS where a sailing's dates
 * are changed ends here, so nobody moves other bookings without seeing them. The answer stands in the History of each booking (SQL 3392).
 */
export function SailingDates({ ask, onClose, onSaved }: { ask: SailingAsk | null; onClose: () => void; onSaved: (moved: number) => void }) {
  const [d, setD] = useState({ polEta: '', polEtd: '', podEta: '' })
  const [rows, setRows] = useState<Moves[] | null>(null)
  const [source, setSource] = useState('')
  const [note, setNote] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!ask) return
    const t = ask.typed
    setD({ polEta: day(t?.polEta ?? ask.now.polEta), polEtd: day(t?.polEtd ?? ask.now.polEtd), podEta: day(t?.podEta ?? ask.now.podEta) })
    setSource(''); setNote(''); setErr(''); setBusy(false)
    setRows(null)
    let live = true
    void Promise.resolve(ask.voyageId ? supabase.rpc('voyage_moves', { p_voyage: ask.voyageId }) : ask.ff ? supabase.rpc('sailing_moves', { p_ff: ask.ff.id }) : { data: [], error: null }).then(({ data, error }) => { if (!live) return; setRows((data as Moves[] | null) ?? []); if (error) setErr('The bookings on this vessel could not be read. Close this and try again.') })
    return () => { live = false }
  }, [ask])
  if (!ask) return null
  const now = { polEta: day(ask.now.polEta), polEtd: day(ask.now.polEtd), podEta: day(ask.now.podEta) }
  const changed = d.polEta !== now.polEta || d.polEtd !== now.polEtd || d.podEta !== now.podEta
  const move = (rows ?? []).filter((r) => r.follows), stay = (rows ?? []).filter((r) => !r.follows)
  const wrong = changed ? dateProblem(now, d, todayIst()) : null, big = bigMoves(now, d)
  const count = ask.voyageId ? move.length : Math.max(1, move.length)
  const list = !!ask.voyageId || (rows?.length ?? 0) > 1 // a booking alone on its vessel needs no list
  const save = async () => {
    const bad = wrong ?? sourceProblem(source, note)
    if (bad) { setErr(bad); return }
    setBusy(true); setErr('')
    const { data, error } = await supabase.rpc('change_sailing_dates', {
      p_voyage: ask.voyageId, p_ff: ask.voyageId ? null : ask.ff?.id ?? null, p_pol_eta: d.polEta || null, p_pol_etd: d.polEtd || null, p_pod_eta: d.podEta || null,
      p_seen: { pol_eta: now.polEta || null, pol_etd: now.polEtd || null, pod_eta: now.podEta || null }, p_source: source, p_note: note.trim() || null,
    })
    if (error) { setBusy(false); setErr(error.message); return }
    if (Number(data) < 0) { setBusy(false); setErr('Not saved yet: this voyage is waiting for an Admin, so its new dates need approval first. Ask an Admin to approve it in Approvals.'); return }
    // the new dates run down the bookings they went to, then the window goes
    await waveRows([...document.querySelectorAll('[data-testid="sailing-moves"] > li[data-moves]')])
    setBusy(false)
    onSaved(Number(data))
  }
  const field = (k: 'polEta' | 'polEtd' | 'podEta', label: string) => (
    <div className="min-w-0">
      <p className="bk-label mb-1">{label}</p>
      <DateInput aria-label={label} value={d[k]} onChange={(v) => { setErr(''); setD((x) => ({ ...x, [k]: v })) }} />
      <p className="bk-caption mt-0.5">{now[k] ? `Now ${fmtDate(now[k])}` : 'Not set now'}{now[k] && d[k] && d[k] !== now[k] ? <b className="bk-warning"> · {moveWords(daysBetween(now[k], d[k]))}</b> : ''}</p>
    </div>
  )
  return (
    <Modal open onClose={onClose} title="Change sailing dates" subtitle={ask.voyageId ? `Voyage ${ask.voyageName}. Every booking on it shows the same dates.` : move.length > 1 ? 'Every open booking on the same vessel and voyage takes the new dates.' : `${ask.ff?.ref ?? 'This booking'}${rows === null ? '' : ' only: no other open booking is on this vessel and voyage.'}`} wide
      footer={
        <div className="bk flex w-full flex-wrap items-center justify-end gap-2">
          {err && <p className="bk-danger mr-auto text-[13px]" role="alert">{err}</p>}
          <button type="button" className="bk-btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="bk-btn bk-btn-primary" disabled={!changed || busy || rows === null || !!wrong} onClick={() => void save()} data-testid="sailing-save">
            {busy ? 'Saving…' : ask.voyageId || count > 1 ? (count ? `Change ${count} booking${count === 1 ? '' : 's'}` : 'Change the voyage') : 'Change the dates'}
          </button>
        </div>
      }>
      <div className="bk space-y-4" data-testid="sailing-dates">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">{!ask.noPolEta && field('polEta', 'POL ETA')}{field('polEtd', 'POL ETD')}{field('podEta', 'POD ETA')}</div>
        {wrong && <p className="bk-note bk-note-danger">{wrong}</p>}
        {!wrong && big.length > 0 && <p className="bk-note bk-note-warn">Please check: {big.join(', ')}. That is more than three weeks.</p>}
        <div>
          <p className="bk-label mb-1">Where did the new dates come from? *</p>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Where the dates came from">
            {DATE_SOURCES.map((s) => <button key={s} type="button" role="radio" aria-checked={source === s} className={`bk-btn bk-btn-sm ${source === s ? 'bk-btn-primary' : ''}`} onClick={() => { setErr(''); setSource(s) }}>{s}</button>)}
          </div>
          <input className="bk-input mt-2" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder={source === 'Other' ? 'Say where from' : 'Note, if any'} aria-label="Note about the dates" />
        </div>
        {list && (
          <div>
            <p className="mb-1.5 text-[13px] font-semibold" style={{ color: 'var(--bk-text)' }}>{rows === null ? 'Bookings on this vessel' : move.length === 0 ? 'No open booking is on this voyage' : move.length === 1 ? 'This changes one booking' : `This changes ${move.length} bookings`}</p>
            {rows === null ? <Skel h={64} /> : (
              <ul className="max-h-60 overflow-y-auto rounded-btn border border-line" data-testid="sailing-moves">
                {[...move, ...stay].map((r) => (
                  <li key={r.id} data-moves={r.follows ? '' : undefined} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-line px-3 py-2 text-[13px] last:border-0">
                    <span data-flip="" className="bk-mono inline-block font-semibold">{r.ref}</span>
                    {r.id === ask.ff?.id && <Chip kind="transit">This booking</Chip>}
                    <span className="bk-text-2 min-w-0 flex-1 basis-40">{[r.customer_name, r.booking_type?.startsWith('NVOCC') ? r.booking_type : '', [r.pol, r.pod].filter(Boolean).join(' → '), r.boxes ? `${r.boxes} container${r.boxes === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ')}</span>
                    {!r.follows && <span className="bk-caption">{r.why}: keeps its own dates</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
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

/** Asks for the change and waits: the number of bookings moved, or null when the person cancels. Used by Save on the booking, the vessel master and the button on the page. */
export function useSailingDates(): { node: React.ReactNode; askSailing: (a: SailingAsk) => Promise<number | null> } {
  const [ask, setAsk] = useState<SailingAsk | null>(null)
  const done = useRef<((v: number | null) => void) | null>(null)
  const askSailing = useCallback((a: SailingAsk) => new Promise<number | null>((res) => { done.current?.(null); done.current = res; setAsk(a) }), [])
  const end = useCallback((v: number | null) => { setAsk(null); done.current?.(v); done.current = null }, [])
  return { askSailing, node: <SailingDates ask={ask} onClose={() => end(null)} onSaved={end} /> }
}
