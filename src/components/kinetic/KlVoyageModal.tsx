import { useEffect, useState } from 'react'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { Modal } from '../ui/Modal'
import { DateInput } from '../ui/DateInput'
import { MasterPicker } from '../masters/MasterPicker'
import { supabase } from '../../lib/supabaseClient'
import type { VesselLeg } from '../../lib/types'
import { KL_VOYAGE_COLS, KL_VOYAGE_TIMES, istShort, istToDb, type KlTimeCol, type KlVoyage } from './klVoyage'

type Draft = { voyage: string; pol: string; polId: string | null; pod: string; podId: string | null; pol_eta: string; pol_etd: string; pod_eta: string; terminal: string } & Record<KlTimeCol, string>
const blankTimes = Object.fromEntries(KL_VOYAGE_TIMES.map(([c]) => [c, ''])) as Record<KlTimeCol, string>
const norm = (v: string | null | undefined) => (v ?? '').trim().toUpperCase()

/**
 * Siddharth, 21 Dec 2026: add a voyage to the voyage master from a booking. It holds the voyage number, route, POL ETA / ETD, POD ETA,
 * terminal, the cut-offs (VGM, SI, gate open, gate close, CY), berthing and sailing (India time). If the vessel already has that voyage
 * number it offers that voyage instead. Someone who may not write to the voyage master can still save it on the booking: the voyage is
 * then added to the master, with these values, when the booking is saved (SQL 2480).
 */
export function KlVoyageModal({ open, vesselId, vesselName, existing, start, onClose, onSaved, onTyped }: {
  open: boolean
  vesselId: string | null
  vesselName: string
  existing: KlVoyage[]
  start: { voyage: string; polEtd?: string | null; podEta?: string | null }
  onClose: () => void
  onSaved: (v: KlVoyage) => void
  /** No write access to the master: put the values on the booking leg; the database adds the voyage when the booking is saved. */
  onTyped: (patch: Partial<VesselLeg>) => void
}) {
  const fresh = (): Draft => ({ voyage: start.voyage, pol: '', polId: null, pod: '', podId: null, pol_eta: '', pol_etd: (start.polEtd ?? '').slice(0, 10), pod_eta: (start.podEta ?? '').slice(0, 10), terminal: '', ...blankTimes })
  const [d, setD] = useState<Draft>(fresh)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => { if (open) { setD(fresh()); setErr('') } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const twin = d.voyage.trim() ? existing.find((v) => norm(v.voyage) === norm(d.voyage)) : undefined
  const badDates = d.pol_etd && d.pod_eta && d.pod_eta < d.pol_etd ? 'POD ETA is before POL ETD.' : d.pol_eta && d.pol_etd && d.pol_etd < d.pol_eta ? 'POL ETD is before POL ETA.' : ''

  const save = async () => {
    if (!vesselId) { setErr('Pick the vessel first.'); return }
    if (!d.voyage.trim()) { setErr('The voyage number is required.'); return }
    if (badDates) { setErr(badDates); return }
    if (twin) { onSaved(twin); return }
    setBusy(true); setErr('')
    const vals: Record<string, unknown> = {
      vessel_id: vesselId, voyage: d.voyage.trim().toUpperCase(), pol: d.pol || null, pol_port_id: d.polId, pod: d.pod || null, pod_port_id: d.podId,
      pol_eta: d.pol_eta || null, pol_etd: d.pol_etd || null, pod_eta: d.pod_eta || null, terminal: d.terminal.trim() || null,
    }
    for (const [c] of KL_VOYAGE_TIMES) vals[c] = istToDb(d[c])
    const { data, error } = await supabase.from('vessel_voyages').insert(vals).select(KL_VOYAGE_COLS)
    setBusy(false)
    const row = (data as KlVoyage[] | null)?.[0]
    if (!error && row) { onSaved(row); return }
    // No access to write the voyage master: keep the values on the booking; the database adds the voyage when the booking is saved.
    const patch: Partial<VesselLeg> = {
      voyageNo: d.voyage.trim().toUpperCase(), etaOrigin: d.pol_eta || null, etdOrigin: d.pol_etd || null, etaDestination: d.pod_eta || null,
    }
    if (d.terminal.trim()) patch.terminal = d.terminal.trim()
    for (const [c, , key] of KL_VOYAGE_TIMES) if (d[c]) (patch as Record<string, string>)[key] = d[c].endsWith('T00:00') ? d[c].slice(0, 10) : d[c]
    onTyped(patch)
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      wide
      title={`Add a voyage to ${vesselName || 'this vessel'}`}
      subtitle="Saved to the voyage master. Every booking on this voyage shows its dates and cut-offs, and a change on any of them updates all."
      footer={
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button size="sm" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : twin ? 'Use this voyage' : 'Save voyage'}</Button>
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="block text-[11px] text-muted">Voyage no. *
          <TextInput className="mt-0.5 font-mono" autoFocus value={d.voyage} onChange={(e) => setD((x) => ({ ...x, voyage: e.target.value.toUpperCase() }))} />
        </label>
        <div className="text-[11px] text-muted">POL (port of loading)
          <MasterPicker master="sea_port" value={d.pol} placeholder="Search the Ports master" onPick={(p) => setD((x) => ({ ...x, pol: p.name, polId: p.id ?? null }))} onClear={() => setD((x) => ({ ...x, pol: '', polId: null }))} />
        </div>
        <div className="text-[11px] text-muted">POD (port of discharge)
          <MasterPicker master="sea_port" value={d.pod} placeholder="Search the Ports master" onPick={(p) => setD((x) => ({ ...x, pod: p.name, podId: p.id ?? null }))} onClear={() => setD((x) => ({ ...x, pod: '', podId: null }))} />
        </div>
        {([['pol_eta', 'POL ETA'], ['pol_etd', 'POL ETD'], ['pod_eta', 'POD ETA']] as const).map(([k, l]) => (
          <label key={k} className="block text-[11px] text-muted">{l}
            <DateInput className="mt-0.5" value={d[k]} onChange={(v) => setD((x) => ({ ...x, [k]: v }))} aria-label={l} />
          </label>
        ))}
        {KL_VOYAGE_TIMES.map(([c, l]) => (
          <label key={c} className="block text-[11px] text-muted">{l} <span className="text-[10px]">(India time)</span>
            <TextInput className="mt-0.5" type="datetime-local" value={d[c]} onChange={(e) => setD((x) => ({ ...x, [c]: e.target.value }))} />
          </label>
        ))}
        <label className="block text-[11px] text-muted">Terminal
          <TextInput className="mt-0.5" value={d.terminal} onChange={(e) => setD((x) => ({ ...x, terminal: e.target.value }))} />
        </label>
      </div>
      {twin && (
        <p className="mt-3 rounded-btn border border-line bg-surface-2/60 px-3 py-2 text-[12px] text-body">
          {vesselName} already has voyage {twin.voyage}{twin.pol_etd ? `, ETD ${istShort(twin.pol_etd)}` : ''}. Saving picks that voyage, and this booking takes its dates and cut-offs.
        </p>
      )}
      {err && <p className="mt-2 text-[12px] text-er">{err}</p>}
    </Modal>
  )
}
