import { useCallback, useEffect, useMemo, useState } from 'react'
import { Button } from '../ui/Button'
import { Select, TextInput } from '../ui/Field'
import { Modal } from '../ui/Modal'
import { DateInput } from '../ui/DateInput'
import { MasterPicker } from './MasterPicker'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate } from '../../lib/dates'

/**
 * Ameya (20 Dec 2026): "i want the vessel to be saved to master or chosen from the master, but the voyage should be in the master as well ...
 * if we're choosing a vessel already in the master, we can choose from the existing voyages or add a voyage in it with a pop up screen".
 * And: "if another booking is in the same vessel, match the dates for eta and etds".
 *
 * So a booking's voyage is always a row of vessel_voyages: picked from the vessel's voyages, or added in the pop-up below. The voyage holds
 * POL ETA, POL ETD and POD ETA, and every booking on it shows those dates (trigger ff_voyage_fill / voyage_dates_to_bookings), so two
 * bookings on the same vessel and voyage always show the same dates. A ship's voyage calls at more than one port, so a voyage row is one
 * voyage number from one POL to one POD: the same voyage number from another port is its own row with its own dates.
 */
export interface VoyageRow {
  id: string
  voyage: string | null
  pol: string | null
  pod: string | null
  pol_port_id: string | null
  pod_port_id: string | null
  pol_eta: string | null
  pol_etd: string | null
  pod_eta: string | null
  pending_by?: string | null
  /** Bookings on this voyage (not deleted, not test). */
  bookings?: number
}

const COLS = 'id, voyage, pol, pod, pol_port_id, pod_port_id, pol_eta, pol_etd, pod_eta, pending_by'
const d10 = (v: string | null | undefined) => (v ? String(v).slice(0, 10) : '')
const norm = (v: string | null | undefined) => (v ?? '').trim().toLowerCase()

/** The vessel's voyages, newest sailing first, each with how many bookings are on it. */
export function useVesselVoyages(vesselId: string | null) {
  const [rows, setRows] = useState<VoyageRow[]>([])
  const [loaded, setLoaded] = useState(false)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!vesselId) { setRows([]); setLoaded(true); return }
    let live = true
    setLoaded(false)
    void (async () => {
      const { data } = await supabase.from('vessel_voyages').select(COLS).eq('vessel_id', vesselId).order('pol_etd', { ascending: false, nullsFirst: false })
      const list = ((data as VoyageRow[]) ?? [])
      if (list.length) {
        const { data: b } = await supabase.from('ff_shipments').select('voyage_id').in('voyage_id', list.map((v) => v.id)).is('deleted_at', null).eq('is_test', false)
        const n = new Map<string, number>()
        for (const r of (b as { voyage_id: string }[]) ?? []) n.set(r.voyage_id, (n.get(r.voyage_id) ?? 0) + 1)
        for (const v of list) v.bookings = n.get(v.id) ?? 0
      }
      if (live) { setRows(list); setLoaded(true) }
    })()
    return () => { live = false }
  }, [vesselId, tick])
  const reload = useCallback(() => setTick((t) => t + 1), [])
  return { rows, loaded, reload }
}

/** "GT650E · Mersin to Hazira · ETD 24 Dec 2026 · 2 bookings" */
export function voyageLabel(v: VoyageRow) {
  const route = v.pol || v.pod ? `${v.pol || '?'} to ${v.pod || '?'}` : ''
  const etd = v.pol_etd ? `ETD ${fmtDate(d10(v.pol_etd))}` : ''
  const b = v.bookings ? `${v.bookings} booking${v.bookings === 1 ? '' : 's'}` : ''
  return [v.voyage || 'Voyage', route, etd, b].filter(Boolean).join(' · ')
}

/** The booking's route, so voyages on the same route come first and a new voyage starts with it. */
export interface RouteHint { pol?: string | null; polId?: string | null; pod?: string | null; podId?: string | null }
const sameRoute = (v: VoyageRow, r: RouteHint) =>
  (r.polId && v.pol_port_id ? r.polId === v.pol_port_id : !!r.pol && norm(v.pol) === norm(r.pol)) &&
  (!v.pod && !v.pod_port_id ? true : r.podId && v.pod_port_id ? r.podId === v.pod_port_id : !!r.pod && norm(v.pod) === norm(r.pod))

const ADD = '__add__'

/**
 * The voyage box on a booking: a dropdown of the picked vessel's voyages (this booking's route first) with "Add a new voyage" at the end,
 * which opens the pop-up. Nothing is typed freely. An older booking whose voyage was typed before this change shows that text with a
 * button to add it to the vessel's voyages.
 */
export function VoyageSelect({ vesselId, voyageId, typed, route, rows, loaded, onPick, onAdd, disabled }: {
  vesselId: string | null
  voyageId: string | null
  /** The voyage number on the booking (an older booking may have one typed, with no voyage picked). */
  typed?: string | null
  route?: RouteHint
  rows: VoyageRow[]
  loaded: boolean
  onPick: (v: VoyageRow | null) => void
  onAdd: () => void
  disabled?: boolean
}) {
  const ordered = useMemo(() => {
    if (!route) return rows
    const a = rows.filter((v) => sameRoute(v, route)), b = rows.filter((v) => !sameRoute(v, route))
    return [...a, ...b]
  }, [rows, route])
  const otherFrom = route ? ordered.findIndex((v) => !sameRoute(v, route)) : -1
  const legacy = !voyageId && (typed ?? '').trim() ? (typed ?? '').trim() : ''
  if (!vesselId) return <Select disabled value=""><option value="">Pick the vessel first</option></Select>
  return (
    <div>
      <Select
        disabled={disabled || !loaded}
        value={voyageId ?? ''}
        onChange={(e) => {
          if (e.target.value === ADD) { onAdd(); return }
          onPick(rows.find((v) => v.id === e.target.value) ?? null)
        }}
      >
        <option value="">{!loaded ? 'Loading voyages…' : legacy ? `${legacy} (typed earlier, not in the vessel's voyages)` : rows.length ? 'Pick a voyage' : 'No voyages yet: add one'}</option>
        {ordered.map((v, i) => (
          <option key={v.id} value={v.id}>{i === otherFrom && otherFrom > 0 ? '— ' : ''}{voyageLabel(v)}{route && !sameRoute(v, route) ? ' (other route)' : ''}{v.pending_by ? ' (waiting for approval)' : ''}</option>
        ))}
        <option value={ADD}>+ Add a new voyage…</option>
      </Select>
      {legacy && (
        <button type="button" className="mt-1 text-[11px] font-semibold text-link hover:underline" onClick={onAdd}>
          Add {legacy} to the vessel's voyages
        </button>
      )}
    </div>
  )
}

export interface VoyageDraft { voyage: string; pol: string; polId: string | null; pod: string; podId: string | null; pol_eta: string; pol_etd: string; pod_eta: string }
export const emptyVoyage: VoyageDraft = { voyage: '', pol: '', polId: null, pod: '', podId: null, pol_eta: '', pol_etd: '', pod_eta: '' }

/**
 * The pop-up that adds a voyage to a vessel in master data. It starts with the booking's voyage number, route and dates where it has them.
 * If that vessel already has the same voyage number on the same route, it offers that voyage instead of making a second one.
 * RKS staff with "Masters: add" save straight to master (0837); anyone else's voyage waits for an Admin but can be used at once.
 */
export function VoyageModal({ open, vesselId, vesselName, start, existing, portMaster, onClose, onSaved }: {
  open: boolean
  vesselId: string | null
  vesselName: string
  start: VoyageDraft
  existing: VoyageRow[]
  portMaster?: 'sea_port'
  onClose: () => void
  onSaved: (v: VoyageRow) => void
}) {
  const [d, setD] = useState<VoyageDraft>(start)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => { if (open) { setD(start); setErr('') } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  // This pop-up can open over the new-booking form, itself a pop-up: Esc closes only this one (the outer Modal skips a key already used).
  useEffect(() => {
    if (!open) return
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); onClose() } }
    window.addEventListener('keydown', h, true)
    return () => window.removeEventListener('keydown', h, true)
  }, [open, onClose])
  const twin = existing.find((v) => norm(v.voyage) === norm(d.voyage) && !!d.voyage.trim()
    && sameRoute(v, { pol: d.pol, polId: d.polId, pod: d.pod, podId: d.podId }))
  const badDates = d.pol_etd && d.pod_eta && d.pod_eta < d.pol_etd ? 'POD ETA is before POL ETD.' : d.pol_eta && d.pol_etd && d.pol_etd < d.pol_eta ? 'POL ETD is before POL ETA.' : ''
  const save = async () => {
    if (!vesselId) { setErr('Pick the vessel first.'); return }
    if (!d.voyage.trim()) { setErr('The voyage number is required.'); return }
    if (twin) { onSaved(twin); return }
    setBusy(true); setErr('')
    const vals: Record<string, unknown> = { vessel_id: vesselId, voyage: d.voyage.trim().toUpperCase() }
    if (d.pol) { vals.pol = d.pol; vals.pol_port_id = d.polId }
    if (d.pod) { vals.pod = d.pod; vals.pod_port_id = d.podId }
    for (const k of ['pol_eta', 'pol_etd', 'pod_eta'] as const) if (d[k]) vals[k] = d[k]
    const { data, error } = await supabase.rpc('rks_master_add', { p_table: 'vessel_voyages', p_values: vals })
    setBusy(false)
    if (error) { setErr(error.message); return }
    onSaved({ ...(data as VoyageRow), bookings: 0 })
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Add a voyage to ${vesselName || 'this vessel'}`}
      subtitle="Saved to the vessel in master data. Every booking on this voyage shows its dates."
      footer={
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button size="sm" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : twin ? 'Use this voyage' : 'Save voyage'}</Button>
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-[11px] text-muted sm:col-span-2">Voyage no. *
          <TextInput className="mt-0.5 font-mono" autoFocus value={d.voyage} onChange={(e) => setD((x) => ({ ...x, voyage: e.target.value.toUpperCase() }))} />
        </label>
        <div className="text-[11px] text-muted">POL (port of loading)
          <MasterPicker master={portMaster ?? 'sea_port'} value={d.pol} placeholder="Search the Ports master" onPick={(p) => setD((x) => ({ ...x, pol: p.name, polId: p.id }))} onClear={() => setD((x) => ({ ...x, pol: '', polId: null }))} />
        </div>
        <div className="text-[11px] text-muted">POD (port of discharge)
          <MasterPicker master={portMaster ?? 'sea_port'} value={d.pod} placeholder="Search the Ports master" onPick={(p) => setD((x) => ({ ...x, pod: p.name, podId: p.id }))} onClear={() => setD((x) => ({ ...x, pod: '', podId: null }))} />
        </div>
        {([['pol_eta', 'POL ETA'], ['pol_etd', 'POL ETD'], ['pod_eta', 'POD ETA']] as const).map(([k, l]) => (
          <label key={k} className="block text-[11px] text-muted">{l}
            <DateInput className="mt-0.5" value={d[k]} onChange={(v) => setD((x) => ({ ...x, [k]: v }))} aria-label={l} />
          </label>
        ))}
      </div>
      {twin && (
        <p className="mt-3 rounded-btn border border-line bg-surface-2/60 px-3 py-2 text-[12px] text-body">
          {vesselName} already has voyage {twin.voyage} on this route{twin.pol_etd ? `, ETD ${fmtDate(d10(twin.pol_etd))}` : ''}. Saving picks that voyage, and this booking takes its dates.
        </p>
      )}
      {badDates && <p className="mt-2 text-[12px] text-er">{badDates}</p>}
      {err && <p className="mt-2 text-[12px] text-er">{err}</p>}
    </Modal>
  )
}

/** The starting values for the pop-up from a booking: its typed voyage number, its route and its dates. */
export function draftFromBooking(b: { voyage?: string | null; pol?: string | null; polId?: string | null; pod?: string | null; podId?: string | null; polEta?: string | null; polEtd?: string | null; podEta?: string | null }): VoyageDraft {
  return {
    voyage: (b.voyage ?? '').trim().toUpperCase(), pol: b.pol ?? '', polId: b.polId ?? null, pod: b.pod ?? '', podId: b.podId ?? null,
    pol_eta: d10(b.polEta), pol_etd: d10(b.polEtd), pod_eta: d10(b.podEta),
  }
}
