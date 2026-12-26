import { Fragment, useCallback, useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, Pencil, Plus } from 'lucide-react'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { toast } from '../ui/Toast'
import { MasterPicker } from './MasterPicker'
import { MasterDeleteButton } from './MasterDeleteButton'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate } from '../../lib/dates'
import { useCompanyKind, useRksLook } from '../../lib/company'
import { KL_VOYAGE_TIMES, istShort, istToDb, istWall, type KlTimeCol } from '../kinetic/klVoyage'
import { KlVoyageBookings } from '../kinetic/KlVoyageBookings'
import { VoyageBookings } from './VoyageBookings'
import { useSailingDates } from '../rks-booking/SailingDates'
import { useFeature } from '../../lib/features'

interface Voy {
  id: string; voyage: string | null; pol: string | null; pod: string | null; pol_port_id: string | null; pod_port_id: string | null
  pol_eta: string | null; pol_etd: string | null; pod_eta: string | null; eta: string | null; etd: string | null
  igm_no: string | null; igm_date: string | null; terminal: string | null; pending_by: string | null
  /** Kinetic voyage master (SQL 2480) */
  vgm_cutoff?: string | null; si_cutoff?: string | null; gate_open?: string | null; gate_close?: string | null; cy_cutoff?: string | null; berthing_at?: string | null; sailing_at?: string | null
}
type Draft = Partial<Record<KlTimeCol, string>> & { voyage: string; pol: string; polId: string | null; pod: string; podId: string | null; pol_eta: string; pol_etd: string; pod_eta: string; igm_no: string; igm_date: string; terminal: string }
const empty: Draft = { voyage: '', pol: '', polId: null, pod: '', podId: null, pol_eta: '', pol_etd: '', pod_eta: '', igm_no: '', igm_date: '', terminal: '' }
const toDraft = (v: Voy): Draft => ({ voyage: v.voyage ?? '', pol: v.pol ?? '', polId: v.pol_port_id, pod: v.pod ?? '', podId: v.pod_port_id, pol_eta: v.pol_eta ?? '', pol_etd: v.pol_etd ?? '', pod_eta: v.pod_eta ?? '', igm_no: v.igm_no ?? '', igm_date: v.igm_date ?? '', terminal: v.terminal ?? '',
  ...Object.fromEntries(KL_VOYAGE_TIMES.map(([c]) => [c, istWall(v[c])])) })
const dash = <span className="text-muted">—</span>

/**
 * A vessel's voyages: as many as it has. Each one holds its POL and POD (picked from the Ports master), POL ETA, POL ETD, POD ETA,
 * IGM no, IGM date and Terminal. Someone with the Vessels tick saves directly; someone who may only add to the master (Staff with the
 * "Masters: add" tick) adds a voyage that waits for Admin approval. Bookings read these dates from the voyage.
 */
export function VoyageSection({ vesselId, canWrite, canPropose }: { vesselId: string; canWrite: boolean; canPropose: boolean }) {
  const [rows, setRows] = useState<Voy[]>([])
  const [loaded, setLoaded] = useState(false)
  const [adding, setAdding] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft>(empty)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const rks = useRksLook()
  // Siddharth, 21 Dec 2026: Kinetic's voyages carry the cut-offs, berthing and sailing, kept in sync with every booking on them (SQL 2480).
  const kl = useCompanyKind() === 'kinetic'
  const rksOnly = useCompanyKind() === 'rks'
  const sailOn = useFeature('sailing_dates') // RKS always, Kinetic by its switch (C6)
  const sailing = useSailingDates()
  const [openId, setOpenId] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data } = await supabase.from('vessel_voyages').select('*').eq('vessel_id', vesselId).order('pol_etd', { ascending: false, nullsFirst: false }).order('etd', { ascending: false, nullsFirst: false })
    setRows((data as Voy[]) ?? []); setLoaded(true)
  }, [vesselId])
  useEffect(() => { void load() }, [load])

  const values = (d: Draft) => ({
    voyage: d.voyage.trim().toUpperCase(), pol: d.pol || null, pod: d.pod || null, pol_port_id: d.polId, pod_port_id: d.podId,
    pol_eta: d.pol_eta || null, pol_etd: d.pol_etd || null, pod_eta: d.pod_eta || null,
    igm_no: d.igm_no.trim() || null, igm_date: d.igm_date || null, terminal: d.terminal.trim() || null,
    ...(kl ? Object.fromEntries(KL_VOYAGE_TIMES.map(([c]) => [c, istToDb(d[c] ?? '')])) : {}),
  })
  const save = async () => {
    if (!draft.voyage.trim()) { setErr('The voyage number is required.'); return }
    // F171: at RKS new dates typed here move other bookings too, so the same window lists them and asks where the dates came from, before anything is saved
    const was = sailOn && editId ? rows.find((v) => v.id === editId) : undefined
    if (was && (['pol_eta', 'pol_etd', 'pod_eta'] as const).some((k) => (was[k] ?? '').slice(0, 10) !== draft[k].slice(0, 10))) {
      setErr('')
      const moved = await sailing.askSailing({ voyageId: was.id, voyageName: was.voyage ?? '', now: { polEta: was.pol_eta ?? '', polEtd: was.pol_etd ?? '', podEta: was.pod_eta ?? '' }, typed: { polEta: draft.pol_eta, polEtd: draft.pol_etd, podEta: draft.pod_eta } })
      if (moved === null) { setErr('Nothing was saved: the sailing dates were not changed.'); return }
    }
    setBusy(true); setErr('')
    let error: { message: string } | null = null
    if (editId) {
      const vals: Record<string, unknown> = values(draft)
      if (was) { delete vals.pol_eta; delete vals.pol_etd; delete vals.pod_eta } // the window above has saved the dates
      const res = await supabase.from('vessel_voyages').update(vals).eq('id', editId).select('id')
      error = res.error ?? (!res.data || res.data.length === 0 ? { message: 'Not saved: you do not have access to change this voyage.' } : null)
    } else if (canWrite) {
      const res = await supabase.from('vessel_voyages').insert({ vessel_id: vesselId, ...values(draft) }).select('id')
      error = res.error ?? (!res.data || res.data.length === 0 ? { message: 'Not saved: you do not have access to add a voyage.' } : null)
    } else {
      const vals: Record<string, unknown> = { vessel_id: vesselId }
      for (const [k, v] of Object.entries(values(draft))) if (v) vals[k] = v
      const res = await supabase.rpc('rks_master_add', { p_table: 'vessel_voyages', p_values: vals })
      error = res.error
    }
    setBusy(false)
    if (error) { setErr(error.message); return }
    toast(editId ? 'Voyage saved' : canWrite || rks ? 'Voyage added' : 'Voyage sent to Admin for approval')
    setAdding(false); setEditId(null); setDraft(empty)
    await load()
  }

  const form = (
    <div className="mb-3 rounded-btn border border-line bg-surface-2/60 p-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="block text-[11px] text-muted">Voyage *<TextInput className="mt-0.5" value={draft.voyage} onChange={(e) => setDraft((d) => ({ ...d, voyage: e.target.value }))} /></label>
        <div className="text-[11px] text-muted">POL (port of loading)<MasterPicker master="sea_port" value={draft.pol} placeholder="Search the Ports master" onPick={(p) => setDraft((d) => ({ ...d, pol: p.name, polId: p.id }))} onClear={() => setDraft((d) => ({ ...d, pol: '', polId: null }))} /></div>
        <div className="text-[11px] text-muted">POD (port of discharge)<MasterPicker master="sea_port" value={draft.pod} placeholder="Search the Ports master" onPick={(p) => setDraft((d) => ({ ...d, pod: p.name, podId: p.id }))} onClear={() => setDraft((d) => ({ ...d, pod: '', podId: null }))} /></div>
        {([['pol_eta', 'POL ETA'], ['pol_etd', 'POL ETD'], ['pod_eta', 'POD ETA'], ['igm_date', 'IGM date']] as const).map(([k, l]) => (
          <label key={k} className="block text-[11px] text-muted">{l}<TextInput className="mt-0.5" type="date" value={draft[k]} onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value }))} /></label>
        ))}
        <label className="block text-[11px] text-muted">IGM no<TextInput className="mt-0.5" value={draft.igm_no} onChange={(e) => setDraft((d) => ({ ...d, igm_no: e.target.value }))} /></label>
        <label className="block text-[11px] text-muted">Terminal<TextInput className="mt-0.5" value={draft.terminal} onChange={(e) => setDraft((d) => ({ ...d, terminal: e.target.value }))} /></label>
        {kl && KL_VOYAGE_TIMES.map(([c, l]) => (
          <label key={c} className="block text-[11px] text-muted">{l} <span className="text-[10px]">(India time)</span><TextInput className="mt-0.5" type="datetime-local" value={draft[c] ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [c]: e.target.value }))} /></label>
        ))}
      </div>
      {kl && editId && <p className="mt-2 text-xs text-muted">A change here goes to every open booking on this voyage: dates, cut-offs, berthing, sailing and terminal.</p>}
      {rks && !kl && editId && <p className="mt-2 text-xs text-muted">{rksOnly ? 'New POL ETA, POL ETD or POD ETA dates also change the open bookings on this voyage. You will see that list before anything is saved.' : 'New POL ETA, POL ETD or POD ETA dates here also change every open booking on this voyage. To see that list first, open the voyage and use Change dates for all.'}</p>}
      {!canWrite && !rks && !editId && <p className="mt-2 text-xs text-muted">This voyage goes to an Admin for approval. Until then only you can use it.</p>}
      {err && <p className="mt-2 text-xs text-er">{err}</p>}
      <div className="mt-3 flex justify-end gap-2">
        <Button size="sm" variant="secondary" onClick={() => { setAdding(false); setEditId(null); setErr('') }}>Cancel</Button>
        <Button size="sm" onClick={() => void save()} disabled={busy}>{busy ? 'Saving…' : editId ? 'Save changes' : canWrite || rks ? 'Save voyage' : 'Send for approval'}</Button>
      </div>
    </div>
  )

  return (
    <section>
      {sailing.node}
      <div className="mb-2 flex items-center justify-between">
        <p className="font-mono text-[10px] uppercase tracking-wide text-muted">Voyage Schedule ({rows.length})</p>
        {(canWrite || canPropose) && (
          <Button size="sm" variant="secondary" onClick={() => { setAdding((v) => !v); setEditId(null); setDraft(empty); setErr('') }}><Plus size={13} /> Add New Voyage</Button>
        )}
      </div>
      {(adding || editId) && form}
      {loaded && rows.length === 0 ? (
        <div className="rounded-btn border border-line bg-surface-2/60 px-3 py-2"><p className="text-[13px] text-muted">No voyages on record for this vessel.</p></div>
      ) : (
        <div className="overflow-x-auto rounded-btn border border-line">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
                {['Voyage', 'POL', 'POD', 'POL ETA', 'POL ETD', 'POD ETA', ...(kl ? ['Cut-offs and berthing'] : []), 'IGM No', 'IGM Date', 'Terminal', ''].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((v) => (
                <Fragment key={v.id}>
                <tr className="border-b border-line text-xs text-body last:border-0">
                  <td className="px-3 py-2 font-mono">{rks || kl ? (
                    <button type="button" className="inline-flex items-center gap-0.5 font-mono text-link hover:underline" onClick={() => setOpenId((o) => (o === v.id ? null : v.id))} title="Show the bookings on this voyage">
                      {openId === v.id ? <ChevronDown size={12} /> : <ChevronRight size={12} />}{v.voyage || 'Voyage'}
                    </button>
                  ) : (v.voyage || dash)}{v.pending_by && <span className="ml-1 text-[10px] font-semibold text-muted">WAITING FOR APPROVAL</span>}</td>
                  <td className="px-3 py-2">{v.pol || dash}</td>
                  <td className="px-3 py-2">{v.pod || dash}</td>
                  <td className="px-3 py-2">{v.pol_eta ? fmtDate(v.pol_eta) : v.eta ? <span title="Imported ETA, not yet placed as POL ETA">{fmtDate(v.eta)}*</span> : dash}</td>
                  <td className="px-3 py-2">{v.pol_etd ? fmtDate(v.pol_etd) : v.etd ? <span title="Imported ETD, not yet placed as POL ETD">{fmtDate(v.etd)}*</span> : dash}</td>
                  <td className="px-3 py-2">{v.pod_eta ? fmtDate(v.pod_eta) : dash}</td>
                  {kl && (
                    <td className="px-3 py-2 text-[11px] leading-4">
                      {KL_VOYAGE_TIMES.some(([c]) => v[c]) ? KL_VOYAGE_TIMES.filter(([c]) => v[c]).map(([c, l]) => (
                        <div key={c} className="whitespace-nowrap"><span className="text-muted">{l}:</span> {istShort(v[c])}</div>
                      )) : dash}
                    </td>
                  )}
                  <td className="px-3 py-2 font-mono">{v.igm_no || dash}</td>
                  <td className="px-3 py-2">{v.igm_date ? fmtDate(v.igm_date) : dash}</td>
                  <td className="px-3 py-2">{v.terminal || dash}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">
                    {canWrite && <button type="button" className="mr-2 text-[11px] font-semibold text-link hover:underline" onClick={() => { setEditId(v.id); setAdding(false); setDraft(toDraft(v)); setErr('') }}><Pencil size={11} className="mr-0.5 inline" />Edit</button>}
                    <MasterDeleteButton table="vessel_voyages" id={v.id} name={`voyage ${v.voyage ?? ''}`} onDone={() => void load()} />
                  </td>
                </tr>
                {kl && openId === v.id && (
                  <tr className="border-b border-line last:border-0"><td colSpan={11} className="p-0"><KlVoyageBookings voyageId={v.id} voyage={v.voyage ?? ''} canChange={canWrite} onChanged={() => void load()} /></td></tr>
                )}
                {rks && !kl && openId === v.id && (
                  <tr className="border-b border-line last:border-0"><td colSpan={10} className="p-0"><VoyageBookings voyage={v} canChange={canWrite} onChanged={() => void load()} /></td></tr>
                )}
                </Fragment>
              ))}
            </tbody>
          </table>
          {rks && !kl && rows.length > 0 && <p className="px-3 py-1.5 text-[10px] text-muted">Open a voyage to see its bookings and change its dates for all of them at once.</p>}
          {kl && rows.length > 0 && <p className="px-3 py-1.5 text-[10px] text-muted">Open a voyage to see every booking on it. Edit a voyage to change its dates and cut-offs on all of them at once.</p>}
          {rows.some((v) => !v.pol_eta && v.eta) && <p className="px-3 py-1.5 text-[10px] text-muted">* imported ETA / ETD from the old vessel list, not yet placed as POL ETA / POL ETD. Edit the voyage to place them.</p>}
        </div>
      )}
    </section>
  )
}
