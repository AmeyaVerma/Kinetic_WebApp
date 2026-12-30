import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { bumpLifecycle } from '../../lib/lifecycleProgress'
import { DateInput, type Refused } from '../ui/DateInput'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import { bkDate, todayIst } from './ui'
import { EMPTY_FIELD, playEmpties } from '../../lib/scenes'

/** One stored file: { path, name, type, size } in the private bucket container-files (SQL 1220). */
interface Stored { path: string; name: string; type?: string; size?: number }
export type PanelRow = { id: string; container_no: string | null; size_type?: string | null; [k: string]: unknown }
interface Col { field: string; label: string }

const MAX = 10 * 1024 * 1024
const OK = /^(application\/pdf|image\/(png|jpeg|webp))$/

/**
 * MNR panel M2 (16 Dec): the One container panel, opened from "Add EIR" on Container info. The dates (same save as the table),
 * return depot, transporter, EIR copy, damage yes/no, what the depot noted and photos. No amounts anywhere. Closed bookings are read only.
 */
export function ContainerPanel({ ffId, rows, cols, openId, canEdit, onOpen, onClose, onChanged }: {
  ffId: string; rows: PanelRow[]; cols: Col[]; /** the container shown, by its id: what is saved always goes to the container that was opened */ openId: string; canEdit: boolean
  onOpen: (id: string) => void; onClose: () => void; onChanged: () => Promise<void> | void
}) {
  const tenantId = useAuthStore((s) => s.activeCompanyId)
  const index = rows.findIndex((x) => x.id === openId), r = rows[index]
  const [depot, setDepot] = useState(''); const [transporter, setTransporter] = useState(''); const [remark, setRemark] = useState('')
  const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false)
  const rid = r?.id
  useEffect(() => {
    if (!r) return
    setDepot((r.return_depot as string) ?? ''); setTransporter((r.transporter as string) ?? ''); setRemark((r.depot_remark as string) ?? ''); setMsg('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rid])
  if (!r) return null
  const eir = (r.eir_file as Stored | null) ?? null
  const photos = (Array.isArray(r.photos) ? r.photos : []) as Stored[]
  const damage = r.damage as boolean | null | undefined

  const saveMnr = async (patch: Record<string, unknown>) => {
    setBusy(true); setMsg('')
    const { error } = await supabase.rpc('set_ff_container_mnr', { p_ff: ffId, p_container: r.id, p_patch: patch })
    setBusy(false)
    if (error) { setMsg(error.message); return false }
    await onChanged(); return true
  }
  const saveDate = async (field: string, v: string): Promise<Refused | void> => {
    setBusy(true); setMsg('')
    const changes = [{ id: r.id, d: v || null, old: (r[field] as string) ?? null }]
    const { error } = await supabase.rpc('set_ff_container_dates', { p_ff: ffId, p_field: field, p_rows: changes })
    setBusy(false)
    if (!error && field === EMPTY_FIELD) playEmpties(rows.map((x) => ({ id: x.id, back: (x[field] as string | null) ?? null })), changes, todayIst())
    await onChanged(); bumpLifecycle(ffId)
    if (error) return { refused: error.message }
  }
  const upload = async (file: File, kind: 'eir' | 'photo'): Promise<Stored | null> => {
    if (file.size > MAX) { setMsg('That file is over 10 MB.'); return null }
    if (!OK.test(file.type)) { setMsg('Please use a PDF, PNG, JPG or WebP file.'); return null }
    if (!tenantId) { setMsg('Sign in again to upload.'); return null }
    const safe = file.name.replace(/[^\w.\- ]+/g, '_').slice(-80)
    const path = `${tenantId}/${ffId}/${r.id}/${kind}-${Date.now()}-${safe}`
    const up = await supabase.storage.from('container-files').upload(path, file, { contentType: file.type })
    if (up.error) { setMsg(up.error.message); return null }
    return { path, name: file.name, type: file.type, size: file.size }
  }
  const view = async (f: Stored) => { const { data } = await supabase.storage.from('container-files').createSignedUrl(f.path, 120); if (data) window.open(data.signedUrl, '_blank', 'noopener') }

  const when = (field: string) => bkDate(r[field] as string, true)
  return (
    <Modal open onClose={onClose} wide title={r.container_no || 'Container'} subtitle={`${r.size_type ?? ''} · box ${index + 1} of ${rows.length}`}
      footer={<div className="flex w-full items-center justify-between">
        <span className="bk-caption" role="status">{msg}</span>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" disabled={index === 0} onClick={() => onOpen(rows[index - 1].id)}>Previous box</Button>
          <Button size="sm" variant="ghost" disabled={index >= rows.length - 1} onClick={() => onOpen(rows[index + 1].id)}>Next box</Button>
          <Button size="sm" onClick={onClose}>Done</Button>
        </div></div>}>
      <div className="space-y-5" data-testid="container-panel">
        <section>
          <h4 className="text-sm font-semibold">Dates</h4>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {cols.map((c) => (
              <label key={c.field} className="flex items-center justify-between gap-3 text-[13px]">
                <span>{c.label}</span>
                {canEdit ? <DateInput aria-label={c.label} value={(r[c.field] as string) ?? ''} className="w-36" disabled={busy} onChange={(v) => saveDate(c.field, v)} />
                  : <span className="bk-mono">{when(c.field) || '-'}</span>}
              </label>
            ))}
          </div>
        </section>

        <section className="grid gap-3 sm:grid-cols-2">
          <label className="text-[13px]"><span className="bk-caption block">Return depot</span>
            <input className="bk-input w-full" value={depot} disabled={!canEdit || busy} maxLength={120} onChange={(e) => setDepot(e.target.value)}
              onBlur={() => { if (depot !== ((r.return_depot as string) ?? '')) void saveMnr({ return_depot: depot }) }} /></label>
          <label className="text-[13px]"><span className="bk-caption block">Transporter</span>
            <input className="bk-input w-full" value={transporter} disabled={!canEdit || busy} maxLength={120} onChange={(e) => setTransporter(e.target.value)}
              onBlur={() => { if (transporter !== ((r.transporter as string) ?? '')) void saveMnr({ transporter }) }} /></label>
        </section>

        <section className="space-y-3">
          <div className="flex items-center gap-2"><h4 className="text-sm font-semibold">Empty return condition (EIR)</h4>
            {damage === true && <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700">Damage reported</span>}</div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="text-[13px]"><span className="bk-caption block">EIR copy</span>
              {eir ? <div className="flex items-center gap-3"><button className="text-brand underline" onClick={() => void view(eir)}>{eir.name}</button>
                  {canEdit && <label className="cursor-pointer text-muted underline">Replace<input type="file" accept=".pdf,image/png,image/jpeg,image/webp" className="hidden" disabled={busy}
                    onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; const s = await upload(f, 'eir'); if (s) await saveMnr({ eir_file: s }) }} /></label>}
                  {canEdit && <button className="text-muted underline" disabled={busy} onClick={() => void saveMnr({ eir_file: null })}>Remove</button>}</div>
                : canEdit ? <label className="inline-block cursor-pointer rounded-md border border-line px-3 py-1.5 text-brand">Add EIR<input type="file" accept=".pdf,image/png,image/jpeg,image/webp" className="hidden" disabled={busy}
                    onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; const s = await upload(f, 'eir'); if (s) await saveMnr({ eir_file: s }) }} /></label>
                  : <span className="bk-muted">None</span>}
            </div>
            <div className="text-[13px]"><span className="bk-caption block">Any damage on return?</span>
              <div className="inline-flex overflow-hidden rounded-md border border-line">
                {([['No', false], ['Yes', true]] as const).map(([label, val]) => (
                  <button key={label} disabled={!canEdit || busy} onClick={() => void saveMnr({ damage: damage === val ? null : val })}
                    className={`px-5 py-1.5 ${damage === val ? (val ? 'bg-red-50 font-semibold text-red-700' : 'bg-surface-2 font-semibold') : ''}`}>{label}</button>
                ))}
              </div></div>
          </div>
          <label className="block text-[13px]"><span className="bk-caption block">What the depot noted</span>
            <input className="bk-input w-full" value={remark} disabled={!canEdit || busy} maxLength={500} onChange={(e) => setRemark(e.target.value)}
              onBlur={() => { if (remark !== ((r.depot_remark as string) ?? '')) void saveMnr({ depot_remark: remark }) }} /></label>
          <div className="text-[13px]"><span className="bk-caption block">Photos ({photos.length})</span>
            <div className="flex flex-wrap items-center gap-2">
              {photos.map((p) => (
                <span key={p.path} className="inline-flex items-center gap-2 rounded-md border border-line px-2 py-1">
                  <button className="text-brand underline" onClick={() => void view(p)}>{p.name}</button>
                  {canEdit && <button aria-label={`Remove ${p.name}`} className="text-muted" disabled={busy} onClick={() => void saveMnr({ photos: photos.filter((x) => x.path !== p.path) })}>×</button>}
                </span>
              ))}
              {canEdit && photos.length < 12 && <label className="cursor-pointer rounded-md border border-dashed border-line px-3 py-1.5 text-muted">Add photo
                <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" disabled={busy}
                  onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; const s = await upload(f, 'photo'); if (s) await saveMnr({ photos: [...photos, s] }) }} /></label>}
            </div></div>
          {damage === true && <p className="bk-note bk-note-warn">Damage = yes tells Accounts to expect a repair bill from the line, and notifies Admin. No amount is worked out.</p>}
        </section>
      </div>
    </Modal>
  )
}
