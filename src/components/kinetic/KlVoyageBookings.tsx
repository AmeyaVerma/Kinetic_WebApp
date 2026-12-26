import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate } from '../../lib/dates'
import { useFeature } from '../../lib/features'
import { useSailingDates, voyageNow } from '../rks-booking/SailingDates'
import { toast } from '../ui/Toast'

interface Row { id: string; booking_ref: string; booking_party_name: string | null; pol: string | null; pod: string | null; etd: string | null; eta: string | null; leg_no: number; legs: number; workflow_status: string | null }

/**
 * Siddharth, 21 Dec 2026: every open Kinetic booking on one voyage, on any of its vessels (a transhipment booking shows which vessel
 * of its trip this voyage is). Read through kl_voyage_bookings (SQL 2480), which follows the reader's own access to bookings.
 */
export function KlVoyageBookings(p: { voyageId: string; voyage?: string; canChange?: boolean; onChanged?: () => void }) {
  return useFeature('sailing_dates') ? <BothKinds {...p} /> : <NvoccOnly voyageId={p.voyageId} />
}

/** C6: the freight and the NVOCC bookings of the voyage together, and "Change dates" with the window that says which of them move. */
interface Both { id: string; ref: string; customer_name: string | null; booking_type: string | null; pol: string | null; pod: string | null; boxes: number; follows: boolean; why: string | null }
function BothKinds({ voyageId, voyage, canChange, onChanged }: Parameters<typeof KlVoyageBookings>[0]) {
  const [rows, setRows] = useState<Both[] | null | undefined>(undefined), sailing = useSailingDates()
  const load = useCallback(() => { void Promise.resolve(supabase.rpc('voyage_moves', { p_voyage: voyageId })).then(({ data, error }) => setRows(error ? null : (data as Both[] | null) ?? []), () => setRows(null)) }, [voyageId])
  useEffect(load, [load])
  const change = async () => {
    const now = await voyageNow(voyageId)
    if (!now) { toast('The voyage could not be read. Try again.'); return }
    const moved = await sailing.askSailing({ voyageId, voyageName: voyage ?? '', now })
    if (moved === null) return
    toast(`Dates changed on voyage ${voyage ?? ''} and ${moved} booking${moved === 1 ? '' : 's'}`)
    onChanged?.(); load()
  }
  return (
    <div className="bg-surface-2/40 px-4 py-2">
      {sailing.node}
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[12px] text-muted">{rows === undefined ? 'Loading bookings…' : rows === null ? 'Could not read the bookings on this voyage.' : rows.length ? `${rows.length} booking${rows.length === 1 ? '' : 's'} on this voyage, freight and NVOCC. The open ones show its dates.` : 'No bookings on this voyage yet.'}</p>
        {canChange && <button type="button" className="min-h-6 text-[12px] font-semibold text-link hover:underline" onClick={() => void change()}>Change sailing dates</button>}
      </div>
      {!!rows?.length && <div className="overflow-x-auto"><table className="w-full text-left text-[12px]">
        <thead><tr className="text-muted">{['Booking', 'Customer', 'Type', 'Route', 'Containers', 'Status'].map((h) => <th key={h} scope="col" className="py-1 pr-3 font-medium">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.id} className="border-t border-line">
            <td className="py-1 pr-3 font-mono"><Link className="text-link hover:underline" to={`/${r.booking_type?.startsWith('NVOCC') ? 'nvocc' : 'freight'}/${r.id}`}>{r.ref}</Link></td>
            <td className="py-1 pr-3">{r.customer_name || '—'}</td><td className="py-1 pr-3">{r.booking_type?.startsWith('NVOCC') ? r.booking_type : `Freight ${r.booking_type ?? ''}`}</td>
            <td className="py-1 pr-3">{[r.pol, r.pod].filter(Boolean).join(' to ') || '—'}</td><td className="py-1 pr-3">{r.boxes || '—'}</td><td className="py-1 pr-3">{r.follows ? 'Open' : `${r.why}, keeps its dates`}</td>
          </tr>))}</tbody>
      </table></div>}
    </div>
  )
}

function NvoccOnly({ voyageId }: { voyageId: string }) {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let live = true
    void supabase.rpc('kl_voyage_bookings', { p_voyage: voyageId }).then(({ data, error }) => {
      if (!live) return
      if (error) { setErr('Could not read the bookings on this voyage.'); setRows([]); return }
      setRows((data as Row[]) ?? [])
    })
    return () => { live = false }
  }, [voyageId])
  if (rows === null) return <p className="px-4 py-2 text-[12px] text-muted">Loading bookings…</p>
  if (err) return <p className="px-4 py-2 text-[12px] text-er">{err}</p>
  if (rows.length === 0) return <p className="px-4 py-2 text-[12px] text-muted">No open bookings on this voyage yet.</p>
  return (
    <div className="bg-surface-2/40 px-4 py-2">
      <p className="mb-1 text-[11px] text-muted">{rows.length} open booking{rows.length === 1 ? '' : 's'} on this voyage. They all show this voyage's dates and cut-offs.</p>
      <table className="w-full text-left text-[12px]">
        <thead><tr className="text-[10px] uppercase tracking-wide text-muted">{['Booking', 'Party', 'Route', 'ETD', 'ETA', 'Vessel', 'Status'].map((h) => <th key={h} className="py-1 pr-3 font-medium">{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t border-line">
              <td className="py-1 pr-3 font-mono"><Link className="text-link hover:underline" to={`/nvocc/${encodeURIComponent(r.booking_ref)}`}>{r.booking_ref}</Link></td>
              <td className="py-1 pr-3">{r.booking_party_name || '—'}</td>
              <td className="py-1 pr-3">{[r.pol, r.pod].filter(Boolean).join(' to ') || '—'}</td>
              <td className="py-1 pr-3">{r.etd ? fmtDate(r.etd) : '—'}</td>
              <td className="py-1 pr-3">{r.eta ? fmtDate(r.eta) : '—'}</td>
              <td className="py-1 pr-3">{r.legs > 1 ? `${r.leg_no} of ${r.legs}` : 'Only vessel'}</td>
              <td className="py-1 pr-3">{r.workflow_status || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
