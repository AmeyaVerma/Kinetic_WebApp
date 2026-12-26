import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '../ui/Button'
import { DateBox } from '../ui/DateInput'
import { toast } from '../ui/Toast'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate } from '../../lib/dates'
import { bigMoves, dateProblem } from '../../lib/bookingDates'
import { useFeature } from '../../lib/features'
import { useSailingDates } from '../rks-booking/SailingDates'

/** The booking columns this panel reads, named (staff may not read whole booking rows). No money columns. */
const COLS = 'id, ref, customer_name, booking_type, pol_eta, pol_etd, pod_eta, lc_closed, closed_at, workflow_status'
interface Bk {
  id: string; ref: string | null; customer_name: string | null; booking_type: string | null
  pol_eta: string | null; pol_etd: string | null; pod_eta: string | null; lc_closed: boolean | null; closed_at: string | null; workflow_status: string | null
  /** 2470: Kinetic NVOCC bookings on the voyage are listed too (they follow its dates since 2470). */
  nvocc?: boolean
}
/** Kinetic NVOCC booking columns read here, named (no money columns). */
const NV_COLS = 'id, booking_ref, booking_party_name, direction, etd, eta, cancelled, voided, workflow_status'
interface NvRow { id: string; booking_ref: string | null; booking_party_name: string | null; direction: string | null; etd: string | null; eta: string | null; cancelled: boolean | null; voided: boolean | null; workflow_status: string | null }
const fromNv = (r: NvRow): Bk => ({
  id: r.id, ref: r.booking_ref, customer_name: r.booking_party_name, booking_type: `NVOCC ${r.direction ?? ''}`.trim(),
  pol_eta: null, pol_etd: r.etd, pod_eta: r.eta, lc_closed: false, closed_at: null,
  workflow_status: r.cancelled || r.voided ? 'Cancelled' : r.workflow_status, nvocc: true,
})
export interface VoyageDates { id: string; voyage: string | null; pol_eta: string | null; pol_etd: string | null; pod_eta: string | null; pending_by: string | null }

/** The same rule the database uses when a voyage's dates change: closed and cancelled bookings keep their own dates. */
const follows = (b: Bk) => !b.lc_closed && !b.closed_at && !['Cancelled', 'Closed'].includes(b.workflow_status ?? '')
const d10 = (v: string | null | undefined) => String(v ?? '').slice(0, 10)
const dash = <span className="text-muted">—</span>

/**
 * N5: one voyage opened to show every booking on it. "Change dates" edits POL ETA, POL ETD and POD ETA once on the voyage; before saving it
 * lists the open bookings that will take the new dates (and the closed or cancelled ones that will not), and asks for confirmation.
 */
export function VoyageBookings({ voyage, canChange, onChanged }: { voyage: VoyageDates; canChange: boolean; onChanged: () => void }) {
  const [rows, setRows] = useState<Bk[] | null>(null)
  const [err, setErr] = useState('')
  const [editing, setEditing] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState({ pol_eta: '', pol_etd: '', pod_eta: '' })

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('ff_shipments').select(COLS).eq('voyage_id', voyage.id).is('deleted_at', null).eq('is_test', false)
      .order('created_at', { ascending: false }).limit(1000)
    if (error) { setErr('Could not read the bookings on this voyage.'); setRows([]); return }
    // NVOCC bookings: only where this company has them; a read error here leaves the freight list as it is.
    const nv = await supabase.from('bookings').select(NV_COLS).eq('voyage_id', voyage.id).eq('is_test', false).order('created_at', { ascending: false }).limit(1000)
    setRows([...((data as Bk[]) ?? []), ...(nv.error ? [] : ((nv.data as NvRow[] | null) ?? []).map(fromNv))])
  }, [voyage.id])
  useEffect(() => { void load() }, [load])

  const open = useMemo(() => (rows ?? []).filter(follows), [rows])
  const kept = useMemo(() => (rows ?? []).filter((b) => !follows(b)), [rows])
  const changed = draft.pol_eta !== d10(voyage.pol_eta) || draft.pol_etd !== d10(voyage.pol_etd) || draft.pod_eta !== d10(voyage.pod_eta)

  // F171: RKS changes a sailing's dates in one window everywhere, with the bookings that move and where the dates came from
  const rks = useFeature('sailing_dates') // RKS always, Kinetic by its switch (C6): its window lists the freight and the NVOCC bookings
  const sailing = useSailingDates()
  const ask = async () => {
    const moved = await sailing.askSailing({ voyageId: voyage.id, voyageName: voyage.voyage ?? '', now: { polEta: d10(voyage.pol_eta), polEtd: d10(voyage.pol_etd), podEta: d10(voyage.pod_eta) } })
    if (moved === null) return
    toast(`Dates changed on voyage ${voyage.voyage ?? ''} and ${moved} booking${moved === 1 ? '' : 's'}`)
    onChanged(); void load()
  }
  const start = () => { setDraft({ pol_eta: d10(voyage.pol_eta), pol_etd: d10(voyage.pol_etd), pod_eta: d10(voyage.pod_eta) }); setEditing(true); setConfirm(false); setErr('') }
  const save = async () => {
    const before = { polEta: voyage.pol_eta, polEtd: voyage.pol_etd, podEta: voyage.pod_eta }, after = { polEta: draft.pol_eta, polEtd: draft.pol_etd, podEta: draft.pod_eta }
    const wrong = dateProblem(before, after, new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })), moved = bigMoves(before, after)
    if (wrong) { setErr(wrong); return }
    if (moved.length && !window.confirm(`Are you sure? ${moved.join(', ')}.${open.length ? `\n\nThis changes ${open.length === 1 ? 'one booking' : `${open.length} bookings`}: ${open.map((b) => b.ref).join(', ')}.` : ''}`)) return
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('set_voyage_dates', { p_voyage: voyage.id, p_pol_eta: draft.pol_eta || null, p_pol_etd: draft.pol_etd || null, p_pod_eta: draft.pod_eta || null })
    if (error) { setBusy(false); setErr(error.message); return }
    // A voyage still waiting for Admin approval may only queue the change, so read it back before saying it is saved.
    const { data: back } = await supabase.from('vessel_voyages').select('pol_eta, pol_etd, pod_eta').eq('id', voyage.id).maybeSingle()
    setBusy(false)
    const b = back as { pol_eta: string | null; pol_etd: string | null; pod_eta: string | null } | null
    if (b && (d10(b.pol_eta) !== draft.pol_eta || d10(b.pol_etd) !== draft.pol_etd || d10(b.pod_eta) !== draft.pod_eta)) {
      setErr('Not saved yet: this voyage is waiting for an Admin, so the new dates need approval first.')
      return
    }
    toast(`Dates changed on voyage ${voyage.voyage ?? ''} and ${open.length} booking${open.length === 1 ? '' : 's'}`)
    setEditing(false); setConfirm(false)
    onChanged(); void load()
  }

  const table = (list: Bk[]) => (
    <table className="w-full text-left text-xs">
      <thead><tr className="border-b border-line text-[10px] uppercase tracking-wide text-muted">
        {['Booking', 'Customer', 'Type', 'POL ETD', 'POD ETA', 'Status'].map((h) => <th key={h} className="px-2 py-1.5 font-medium">{h}</th>)}
      </tr></thead>
      <tbody>
        {list.map((b) => (
          <tr key={b.id} className="border-b border-line last:border-0">
            <td className="px-2 py-1.5 font-mono"><Link to={b.nvocc ? `/nvocc/${encodeURIComponent(b.ref ?? b.id)}` : `/freight/${b.id}`} className="text-link hover:underline">{b.ref || 'Booking'}</Link></td>
            <td className="px-2 py-1.5">{b.customer_name || dash}</td>
            <td className="px-2 py-1.5">{b.booking_type || dash}</td>
            <td className="px-2 py-1.5">{b.pol_etd ? fmtDate(b.pol_etd) : dash}</td>
            <td className="px-2 py-1.5">{b.pod_eta ? fmtDate(b.pod_eta) : dash}</td>
            <td className="px-2 py-1.5">{follows(b) ? 'Open' : b.workflow_status === 'Cancelled' ? 'Cancelled' : 'Closed'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )

  return (
    <div className="space-y-3 bg-surface-2/60 p-3">
      {sailing.node}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold text-heading">
          Bookings on voyage {voyage.voyage ?? ''}{rows ? ` (${rows.length}: ${open.length} open${kept.length ? `, ${kept.length} closed or cancelled` : ''})` : ''}
        </p>
        {canChange && !editing && rows && <Button size="sm" variant="secondary" onClick={() => (rks ? void ask() : start())} disabled={!!voyage.pending_by} title={voyage.pending_by ? 'This voyage is waiting for Admin approval' : undefined}>Change dates for all</Button>}
      </div>

      {editing && (
        <div className="rounded-btn border border-line bg-surface p-3">
          {!confirm ? (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {([['pol_eta', 'POL ETA'], ['pol_etd', 'POL ETD'], ['pod_eta', 'POD ETA']] as const).map(([k, l]) => (
                  <label key={k} className="block text-[11px] text-muted">{l}
                    <DateBox value={draft[k]} onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value }))} className="mt-0.5 block w-full rounded-input border border-line bg-surface px-2 py-1.5 text-xs text-heading" />
                  </label>
                ))}
              </div>
              <div className="mt-3 flex justify-end gap-2">
                <Button size="sm" variant="secondary" onClick={() => setEditing(false)}>Cancel</Button>
                <Button size="sm" onClick={() => setConfirm(true)} disabled={!changed}>Review the change</Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-xs text-body">
                Change voyage {voyage.voyage ?? ''} to POL ETA {draft.pol_eta ? fmtDate(draft.pol_eta) : 'blank'}, POL ETD {draft.pol_etd ? fmtDate(draft.pol_etd) : 'blank'}, POD ETA {draft.pod_eta ? fmtDate(draft.pod_eta) : 'blank'}?
                {' '}{open.length === 0 ? 'No open booking is on this voyage, so only the voyage changes.' : `These ${open.length} open booking${open.length === 1 ? '' : 's'} will show the new dates:`}
              </p>
              {open.length > 0 && <div className="mt-2 max-h-64 overflow-auto rounded-btn border border-line">{table(open)}</div>}
              {kept.length > 0 && <p className="mt-2 text-[11px] text-muted">{kept.length} closed or cancelled booking{kept.length === 1 ? '' : 's'} keep their own dates.</p>}
              <div className="mt-3 flex justify-end gap-2">
                <Button size="sm" variant="secondary" onClick={() => setConfirm(false)} disabled={busy}>Back</Button>
                <Button size="sm" onClick={() => void save()} disabled={busy}>{busy ? 'Saving…' : open.length === 0 ? 'Yes, change the voyage' : `Yes, change the voyage and ${open.length} booking${open.length === 1 ? '' : 's'}`}</Button>
              </div>
            </>
          )}
        </div>
      )}

      {err && <p className="text-xs text-er">{err}</p>}
      {rows === null ? <p className="text-xs text-muted">Loading bookings…</p>
        : rows.length === 0 ? <p className="text-xs text-muted">No booking uses this voyage yet.</p>
          : !confirm && <div className="overflow-x-auto rounded-btn border border-line bg-surface">{table(rows)}</div>}
    </div>
  )
}
