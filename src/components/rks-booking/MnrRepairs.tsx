import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { CURRENCIES, REPAIR_STATUSES, costHidden, costText, totalText, type RepairRow, type RepairStatus, type StoredFile } from '../../lib/rksRepairs'
import { shownNo } from '../../lib/containerSlots'
import { DateInput } from '../ui/DateInput'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import { BkCard, bkDate } from './ui'

const MAX = 10 * 1024 * 1024
const OK_FILE = /^(application\/pdf|image\/(png|jpeg|webp))$/
const OK_PHOTO = /^image\/(png|jpeg|webp)$/
export interface RepairBox { id: string; container_no: string | null; size_type: string | null }

/** A missing function means SQL 1613 has not been run yet. */
const notReady = (e: { code?: string; message?: string } | null) => !!e && (e.code === '42883' || e.code === 'PGRST202' || /rks_container_repairs|could not find the function/i.test(e.message ?? ''))

/**
 * MNR booking page > Repairs (RKS, Ameya 19 Dec, SQL 1613): for the container he picks, the repair invoice (no., date, files), the damage /
 * repair cost and photos. A container can have more than one repair. The cost shows only to Admin (money rule); other staff can type it once.
 */
export function MnrRepairs({ ffId, boxes }: { ffId: string; boxes: RepairBox[] }) {
  const [rows, setRows] = useState<RepairRow[] | null>(null)
  const [ready, setReady] = useState(true)
  const [err, setErr] = useState('')
  const [edit, setEdit] = useState<RepairRow | 'new' | null>(null)
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('rks_container_repairs', { p_ff: ffId })
    if (notReady(error)) { setReady(false); setRows([]); return }
    if (error) { setErr(error.message); setRows([]); return }
    setRows((data as RepairRow[]) ?? [])
  }, [ffId])
  useEffect(() => { void load() }, [load])

  const remove = async (r: RepairRow) => {
    if (!window.confirm(`Remove this repair on ${shownNo(r.container_no) ?? 'the container'}?`)) return
    const { error } = await supabase.rpc('delete_ff_container_repair', { p_id: r.id })
    if (error) setErr(error.message); else { setErr(''); await load() }
  }
  const n = rows?.length ?? 0
  const total = rows ? totalText(rows) : ''
  return (
    <BkCard title={`Repairs${n ? ` · ${n}` : ''}`} action={ready && boxes.length > 0 ? <Button size="sm" onClick={() => setEdit('new')}>Add repair</Button> : undefined}>
      {!ready ? <p className="bk-note bk-note-warn">Repairs start once the database update SQL 1613 is run.</p>
        : !boxes.length ? <p className="bk-muted text-[13px]">Add containers on the booking first; a repair is for one container.</p>
        : rows === null ? <p className="bk-caption">Loading</p>
        : !n ? <p className="bk-muted text-[13px]">No repairs on this booking. Use Add repair to put in the invoice, cost and photos for a container.</p>
        : (
          <div className="overflow-x-auto">
            <table className="bk-table min-w-[56rem]">
              <thead><tr><th>Container</th><th>Status</th><th>Invoice</th><th>Repair cost</th><th>Files</th><th>Remark</th><th /></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.id}>
                  <td><span className="bk-mono font-semibold">{shownNo(r.container_no) ?? 'No number yet'}</span> <span className="bk-caption">{r.size_type}</span></td>
                  <td className={r.status === 'Repaired' ? 'text-emerald-700' : 'font-semibold text-amber-700'}>{r.status}</td>
                  <td>{r.invoice_no || '–'}{r.invoice_date && <div className="bk-caption">{bkDate(r.invoice_date, true)}</div>}</td>
                  <td className={costHidden(r) || !r.cost_entered ? 'text-muted' : 'bk-mono'}>{costText(r)}</td>
                  <td className="text-[13px]">{(r.invoice_files ?? []).length} invoice file{(r.invoice_files ?? []).length === 1 ? '' : 's'} · {(r.photos ?? []).length} photo{(r.photos ?? []).length === 1 ? '' : 's'}</td>
                  <td className="max-w-[16rem] truncate" title={r.remark ?? ''}>{r.remark || '–'}</td>
                  <td className="whitespace-nowrap text-right"><button className="bk-link text-[13px]" onClick={() => setEdit(r)}>Open</button>
                    {r.mine || !costHidden(r) ? <button className="ml-3 text-[13px] text-muted underline" onClick={() => void remove(r)}>Remove</button> : null}</td>
                </tr>))}</tbody>
            </table>
            {total && <p className="bk-caption mt-2">Total repair cost on this booking: <span className="font-semibold">{total}</span></p>}
          </div>
        )}
      {err && <p className="bk-caption mt-2 text-red-700" role="status">{err}</p>}
      {edit && <RepairForm ffId={ffId} boxes={boxes} row={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={async () => { setEdit(null); await load() }} />}
    </BkCard>
  )
}

function RepairForm({ ffId, boxes, row, onClose, onSaved }: { ffId: string; boxes: RepairBox[]; row: RepairRow | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const tenantId = useAuthStore((s) => s.activeCompanyId)
  const [box, setBox] = useState(row?.container_id ?? (boxes.length === 1 ? boxes[0].id : ''))
  const [status, setStatus] = useState<RepairStatus>(row?.status ?? 'Repair pending')
  const [invNo, setInvNo] = useState(row?.invoice_no ?? '')
  const [invDate, setInvDate] = useState(row?.invoice_date ?? '')
  const locked = !!row && costHidden(row)
  const [cost, setCost] = useState(row && row.repair_cost != null ? String(Number(row.repair_cost)) : '')
  const [cur, setCur] = useState(row?.currency ?? 'INR')
  const [remark, setRemark] = useState(row?.remark ?? '')
  const [files, setFiles] = useState<StoredFile[]>(row?.invoice_files ?? [])
  const [photos, setPhotos] = useState<StoredFile[]>(row?.photos ?? [])
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState('')

  const upload = async (file: File, kind: 'repair-invoice' | 'repair-photo'): Promise<StoredFile | null> => {
    if (!box) { setMsg('Pick the container first.'); return null }
    if (file.size > MAX) { setMsg(`${file.name} is over 10 MB.`); return null }
    if (!(kind === 'repair-photo' ? OK_PHOTO : OK_FILE).test(file.type)) { setMsg(kind === 'repair-photo' ? 'Please use a PNG, JPG or WebP photo.' : 'Please use a PDF, PNG, JPG or WebP file.'); return null }
    if (!tenantId) { setMsg('Sign in again to upload.'); return null }
    const safe = file.name.replace(/[^\w.\- ]+/g, '_').slice(-80)
    const path = `${tenantId}/${ffId}/${box}/${kind}-${Date.now()}-${safe}`
    const up = await supabase.storage.from('container-files').upload(path, file, { contentType: file.type })
    if (up.error) { setMsg(up.error.message); return null }
    return { path, name: file.name, type: file.type, size: file.size }
  }
  const addFiles = async (list: FileList | null, kind: 'repair-invoice' | 'repair-photo') => {
    if (!list?.length) return
    setBusy(true); setMsg('')
    const room = kind === 'repair-photo' ? 12 - photos.length : 5 - files.length
    const picked = [...list].slice(0, Math.max(0, room))
    if (list.length > picked.length) setMsg(kind === 'repair-photo' ? 'Up to 12 photos per repair.' : 'Up to 5 invoice files per repair.')
    const done: StoredFile[] = []
    for (const f of picked) { const s = await upload(f, kind); if (s) done.push(s) }
    if (kind === 'repair-photo') setPhotos((p) => [...p, ...done]); else setFiles((p) => [...p, ...done])
    setBusy(false)
  }
  const view = async (f: StoredFile) => { const { data } = await supabase.storage.from('container-files').createSignedUrl(f.path, 120); if (data) window.open(data.signedUrl, '_blank', 'noopener') }
  const moved = !!row && box !== row.container_id

  const save = async () => {
    if (!box) { setMsg('Pick the container this repair is for.'); return }
    if (cost && !(Number(cost) >= 0)) { setMsg('The repair cost must be a number.'); return }
    const patch: Record<string, unknown> = { status, invoice_no: invNo, invoice_date: invDate || null, remark, invoice_files: files, photos }
    if (!locked) { patch.repair_cost = cost === '' ? null : cost; patch.currency = cur }
    setBusy(true); setMsg('')
    // a repair moved to another container is saved as a new one there, then the old one is removed
    const { error } = await supabase.rpc('save_ff_container_repair', { p_ff: ffId, p_container: box, p_id: row && !moved ? row.id : null, p_patch: patch })
    if (!error && moved && row) { const d = await supabase.rpc('delete_ff_container_repair', { p_id: row.id }); if (d.error) { setBusy(false); setMsg(d.error.message); return } }
    setBusy(false)
    if (error) { setMsg(error.message); return }
    await onSaved()
  }

  const chosen = boxes.find((b) => b.id === box)
  return (
    <Modal open onClose={onClose} wide title={row ? 'Repair' : 'Add repair'} subtitle={chosen ? `${shownNo(chosen.container_no) ?? 'No number yet'} · ${chosen.size_type ?? ''}` : 'Pick the container'}
      footer={<div className="flex w-full items-center justify-between gap-3"><span className="bk-caption" role="status">{msg}</span>
        <div className="flex gap-2"><Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button><Button size="sm" disabled={busy} onClick={() => void save()}>{busy ? 'Saving' : 'Save repair'}</Button></div></div>}>
      <div className="space-y-4 text-[13px]" data-testid="repair-form">
        <div className="grid gap-3 sm:grid-cols-2">
          <label><span className="bk-caption block">Container</span>
            <select className="bk-input w-full" value={box} disabled={busy || files.length + photos.length > 0} title={files.length + photos.length > 0 ? 'Files are kept with this container; remove them to pick another' : undefined} onChange={(e) => setBox(e.target.value)}>
              <option value="">Pick a container</option>
              {boxes.map((b) => <option key={b.id} value={b.id}>{shownNo(b.container_no) ?? 'No number yet'} · {b.size_type ?? ''}</option>)}
            </select></label>
          <div><span className="bk-caption block">Status</span>
            <div className="inline-flex overflow-hidden rounded-md border border-line">
              {REPAIR_STATUSES.map((s) => <button key={s} type="button" onClick={() => setStatus(s)} className={`px-4 py-1.5 ${status === s ? (s === 'Repaired' ? 'bg-emerald-50 font-semibold text-emerald-700' : 'bg-amber-50 font-semibold text-amber-800') : ''}`}>{s}</button>)}
            </div></div>
          <label><span className="bk-caption block">Invoice no.</span><input className="bk-input w-full" value={invNo} maxLength={60} onChange={(e) => setInvNo(e.target.value)} /></label>
          <label><span className="bk-caption block">Invoice date</span><DateInput aria-label="Invoice date" value={invDate} onChange={setInvDate} className="w-40" /></label>
          <div><span className="bk-caption block">Damage / repair cost</span>
            {locked ? <p className="py-1.5 text-muted">Entered. Only an Admin sees or changes the amount.</p> : (
              <div className="flex gap-2">
                <select aria-label="Currency" className="bk-input !w-24" value={cur} onChange={(e) => setCur(e.target.value)}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>
                <input aria-label="Repair cost" inputMode="decimal" className="bk-input w-full" value={cost} placeholder="0" onChange={(e) => setCost(e.target.value.replace(/[^\d.]/g, ''))} />
              </div>)}
            {!locked && <span className="bk-caption">Once entered, only an Admin sees the amount or can change it.</span>}</div>
          <label><span className="bk-caption block">Remark</span><input className="bk-input w-full" value={remark} maxLength={500} placeholder="What was damaged, who repaired it" onChange={(e) => setRemark(e.target.value)} /></label>
        </div>
        {(['repair-invoice', 'repair-photo'] as const).map((kind) => {
          const list = kind === 'repair-photo' ? photos : files
          const set = kind === 'repair-photo' ? setPhotos : setFiles
          const max = kind === 'repair-photo' ? 12 : 5
          return (
            <div key={kind}><span className="bk-caption block">{kind === 'repair-photo' ? `Photos (${list.length})` : `Invoice copy (${list.length})`}</span>
              <div className="flex flex-wrap items-center gap-2">
                {list.map((p) => (
                  <span key={p.path} className="inline-flex items-center gap-2 rounded-md border border-line px-2 py-1">
                    <button type="button" className="text-brand underline" onClick={() => void view(p)}>{p.name}</button>
                    <button type="button" aria-label={`Remove ${p.name}`} className="text-muted" disabled={busy} onClick={() => set(list.filter((x) => x.path !== p.path))}>×</button>
                  </span>))}
                {list.length < max && <label className={`cursor-pointer rounded-md border border-dashed border-line px-3 py-1.5 ${box ? 'text-muted' : 'cursor-not-allowed text-muted/60'}`}>
                  {kind === 'repair-photo' ? 'Add photos' : 'Add invoice'}
                  <input type="file" multiple className="hidden" disabled={busy || !box} accept={kind === 'repair-photo' ? 'image/png,image/jpeg,image/webp' : '.pdf,image/png,image/jpeg,image/webp'}
                    onChange={(e) => { const l = e.target.files; void addFiles(l, kind).then(() => { e.target.value = '' }) }} /></label>}
              </div></div>)
        })}
        <p className="bk-caption">Files are saved with the container. They show here and on the repair reports; nothing is sent to anyone.</p>
      </div>
    </Modal>
  )
}
