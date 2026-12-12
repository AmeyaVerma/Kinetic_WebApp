import { useCallback, useEffect, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import type { FfShipment } from '../../lib/types'
import { DateInput } from '../ui/DateInput'
import { BkCard, bkDate } from './ui'

interface Row { id: string; seq: number; vessel_name: string; voyage: string | null; port_name: string | null; eta: string | null; etd: string | null }
type Draft = { vessel_name: string; voyage: string; port_name: string; eta: string; etd: string }
const EMPTY: Draft = { vessel_name: '', voyage: '', port_name: '', eta: '', etd: '' }

/**
 * 12 Dec (Siddharth 7): transhipment vessel(s) on the booking, in order. The main vessel, voyage and dates stay in Routing;
 * each row here is one transhipment: vessel, voyage, the transhipment port, ETA and ETD there (table ff_tranship_vessels, 0733).
 * Saved straight away (not through the header Edit / Save); every change is audited and shows in History.
 */
export function TranshipVessels({ shipment: f, canEdit }: { shipment: FfShipment; canEdit: boolean }) {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [missing, setMissing] = useState(false)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [editId, setEditId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null)

  const load = useCallback(async () => {
    if (!f.dbId) return
    const { data, error } = await supabase.from('ff_tranship_vessels').select('id, seq, vessel_name, voyage, port_name, eta, etd').eq('ff_shipment_id', f.dbId).order('seq')
    // until 0733 is applied the table is not there: show nothing rather than an error
    if (error) { setMissing(true); setRows([]); return }
    setRows((data as Row[]) ?? [])
  }, [f.dbId])
  useEffect(() => { void load() }, [load])

  if (missing || !f.dbId) return null
  if (rows && rows.length === 0 && !canEdit) return null

  const save = async () => {
    if (!draft) return
    const vessel = draft.vessel_name.trim()
    if (!vessel) { setMsg({ text: 'Vessel name is required.', bad: true }); return }
    if (draft.eta && draft.etd && draft.etd < draft.eta) { setMsg({ text: 'ETD at the transhipment port cannot be before its ETA.', bad: true }); return }
    const vals = {
      vessel_name: vessel.toUpperCase(), voyage: draft.voyage.trim().toUpperCase() || null, port_name: draft.port_name.trim() || null,
      eta: draft.eta || null, etd: draft.etd || null,
    }
    setBusy(true); setMsg(null)
    const { error } = editId
      ? await supabase.from('ff_tranship_vessels').update(vals).eq('id', editId)
      : await supabase.from('ff_tranship_vessels').insert({ ...vals, ff_shipment_id: f.dbId, seq: (rows?.reduce((m, r) => Math.max(m, r.seq), 0) ?? 0) + 1 })
    setBusy(false)
    if (error) { setMsg({ text: error.message, bad: true }); return }
    setMsg({ text: editId ? 'Transhipment vessel saved.' : 'Transhipment vessel added.' })
    setDraft(null); setEditId(null)
    await load()
  }
  const remove = async (r: Row) => {
    if (!window.confirm(`Remove transhipment vessel ${r.vessel_name}?`)) return
    setBusy(true); setMsg(null)
    const { error } = await supabase.from('ff_tranship_vessels').delete().eq('id', r.id)
    setBusy(false)
    if (error) { setMsg({ text: error.message, bad: true }); return }
    setMsg({ text: 'Transhipment vessel removed.' })
    await load()
  }
  const set = (k: keyof Draft, v: string) => setDraft((d) => ({ ...(d ?? EMPTY), [k]: v }))

  return (
    <BkCard
      title="Transhipment vessels"
      tag={rows ? <span className="bk-caption">{rows.length}</span> : undefined}
      action={canEdit && !draft && (
        <button type="button" className="bk-btn bk-btn-sm" onClick={() => { setDraft(EMPTY); setEditId(null); setMsg(null) }}>
          <Plus size={13} aria-hidden="true" /> Add transhipment vessel
        </button>
      )}
    >
      {rows === null ? <p className="bk-muted text-[13px]">Loading…</p> : rows.length === 0 && !draft ? (
        <p className="bk-muted text-[13px]">No transhipment. The main vessel and voyage are in Routing above.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]" data-testid="tranship-table">
            <thead><tr className="bk-caption text-left">
              <th className="py-1 pr-3">#</th><th className="py-1 pr-3">Vessel</th><th className="py-1 pr-3">Voyage</th><th className="py-1 pr-3">Transhipment port</th>
              <th className="py-1 pr-3">ETA</th><th className="py-1 pr-3">ETD</th>{canEdit && <th />}
            </tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id} className="border-t" style={{ borderColor: 'var(--bk-row)' }}>
                  <td className="bk-mono py-1.5 pr-3">{i + 1}</td>
                  <td className="py-1.5 pr-3 font-medium">{r.vessel_name}</td>
                  <td className="bk-mono py-1.5 pr-3">{r.voyage ?? '-'}</td>
                  <td className="py-1.5 pr-3">{r.port_name ?? '-'}</td>
                  <td className="bk-mono py-1.5 pr-3">{r.eta ? bkDate(r.eta, true) : '-'}</td>
                  <td className="bk-mono py-1.5 pr-3">{r.etd ? bkDate(r.etd, true) : '-'}</td>
                  {canEdit && (
                    <td className="py-1.5 text-right whitespace-nowrap">
                      <button type="button" className="bk-link text-[12px]" disabled={busy} onClick={() => { setEditId(r.id); setDraft({ vessel_name: r.vessel_name, voyage: r.voyage ?? '', port_name: r.port_name ?? '', eta: r.eta ?? '', etd: r.etd ?? '' }); setMsg(null) }}>Edit</button>
                      <button type="button" className="bk-muted ml-2 align-middle" disabled={busy} aria-label={`Remove ${r.vessel_name}`} onClick={() => void remove(r)}><Trash2 size={13} aria-hidden="true" /></button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {draft && (
        <div className="bk-note mt-3 space-y-2" data-testid="tranship-form">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-5">
            <label className="bk-label">Vessel *<input className="bk-input mt-1" value={draft.vessel_name} maxLength={120} onChange={(e) => set('vessel_name', e.target.value)} /></label>
            <label className="bk-label">Voyage<input className="bk-input mt-1" value={draft.voyage} maxLength={40} onChange={(e) => set('voyage', e.target.value)} /></label>
            <label className="bk-label">Transhipment port<input className="bk-input mt-1" value={draft.port_name} maxLength={120} placeholder="e.g. Colombo (LKCMB)" onChange={(e) => set('port_name', e.target.value)} /></label>
            <label className="bk-label">ETA at port<DateInput className="mt-1" value={draft.eta} onChange={(v) => set('eta', v)} aria-label="ETA at transhipment port" /></label>
            <label className="bk-label">ETD from port<DateInput className="mt-1" value={draft.etd} onChange={(v) => set('etd', v)} aria-label="ETD from transhipment port" /></label>
          </div>
          <div className="flex gap-2">
            <button type="button" className="bk-btn bk-btn-primary bk-btn-sm" disabled={busy} onClick={() => void save()}>{editId ? 'Save' : 'Add'}</button>
            <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" disabled={busy} onClick={() => { setDraft(null); setEditId(null) }}>Cancel</button>
          </div>
        </div>
      )}
      {msg && <p className={`bk-note mt-3 ${msg.bad ? 'bk-note-danger' : 'bk-note-ok'}`} role="status">{msg.text}</p>}
    </BkCard>
  )
}
