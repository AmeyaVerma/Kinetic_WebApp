import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { useContainerRights } from '../../lib/containerRights'
import { shownNo } from '../../lib/containerSlots'
import type { MnrBooking } from '../../lib/rksMnr'
import { REPAIR_STATUSES, STATUS_LABEL, SHOWN_LABEL, costNum, highCost, readCost, shownStatus, type RepairRow, type StoredFile } from '../../lib/rksRepairs'
import { DateInput } from '../ui/DateInput'
import { BkCard, amount, bkDate, todayIst } from './ui'

/**
 * Repairs on the MNR booking page (RKS, Ameya 19 Dec): per container, the repair status, who pays, the damage cost, the line's or depot's
 * repair invoice (number, date, file), repair photos, the repaired date and a note. Saves through set_ff_container_repair (SQL 1613);
 * reads rks_mnr_repairs(p_ff). A container that came back with damage = yes shows here on its own; any other container can be added.
 * Files go to the private bucket container-files under <company>/<booking>/<container>/ (staff of the company only).
 * The damage cost is the only amount: no sell rate, no profit. Closed bookings are not on MNR, so they never reach this card.
 */
const MAX = 10 * 1024 * 1024
const DOC_OK = /^(application\/pdf|image\/(png|jpeg|webp))$/
const IMG_OK = /^image\/(png|jpeg|webp)$/
const CURRENCIES = ['INR', 'USD', 'EUR', 'AED', 'SGD', 'GBP']

export function MnrRepairs({ b }: { b: MnrBooking }) {
  const canEdit = useContainerRights().repairs // Dhananjay and the admins (3342)
  const tenantId = useAuthStore((s) => s.activeCompanyId)
  const [rows, setRows] = useState<RepairRow[] | null>(null)
  const [err, setErr] = useState('')
  const [msg, setMsgText] = useState('')
  /** the container the message is about; it stands on that container */ const [at, setAt] = useState('')
  const [ok, setOk] = useState(false)
  const setMsg = (t: string, good = false) => { setMsgText(t); setOk(good) }
  const [busy, setBusy] = useState('')
  const [added, setAdded] = useState<string[]>([])
  const [pick, setPick] = useState('')

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('rks_mnr_repairs', { p_ff: b.ff_id })
    if (error) setErr(/does not exist|schema cache|Could not find/i.test(error.message) ? 'Repairs start once the database update SQL 1613 is run.' : error.message)
    else { setErr(''); setRows((data as RepairRow[]) ?? []) }
  }, [b.ff_id])
  useEffect(() => { void load() }, [load])

  const byBox = useMemo(() => new Map((rows ?? []).map((r) => [r.container_id, r])), [rows])
  // shown: containers with a repair record or damage = yes, and any the person just picked to add
  const shown = b.boxes.filter((x) => x.container_id && (byBox.has(x.container_id) || added.includes(x.container_id)))
  const others = b.boxes.filter((x) => x.container_id && !shown.includes(x))

  const save = async (containerId: string, patch: Record<string, unknown>) => {
    setBusy(containerId); setAt(containerId); setMsg('')
    const { error } = await supabase.rpc('set_ff_container_repair', { p_ff: b.ff_id, p_container: containerId, p_patch: patch })
    if (error) setMsg(`Not saved: ${error.message}`); else setMsg('Saved.', true)
    await load()
    setBusy('')
    return !error
  }
  const upload = async (containerId: string, file: File, kind: 'repair-invoice' | 'repair-photo'): Promise<StoredFile | null> => {
    setAt(containerId)
    if (file.size > MAX) { setMsg('That file is over 10 MB.'); return null }
    if (!(kind === 'repair-photo' ? IMG_OK : DOC_OK).test(file.type)) { setMsg(kind === 'repair-photo' ? 'Please use a PNG, JPG or WebP photo.' : 'Please use a PDF, PNG, JPG or WebP file.'); return null }
    if (!tenantId) { setMsg('Sign in again to upload.'); return null }
    const safe = file.name.replace(/[^\w.\- ]+/g, '_').slice(-80)
    const path = `${tenantId}/${b.ff_id}/${containerId}/${kind}-${Date.now()}-${safe}`
    const up = await supabase.storage.from('container-files').upload(path, file, { contentType: file.type })
    if (up.error) { setMsg(up.error.message); return null }
    return { path, name: file.name, type: file.type, size: file.size }
  }
  const view = async (f: StoredFile) => { const { data } = await supabase.storage.from('container-files').createSignedUrl(f.path, 120); if (data) window.open(data.signedUrl, '_blank', 'noopener') }

  const nOpen = (rows ?? []).filter((r) => { const s = shownStatus(r); return s !== 'settled' && s !== 'no_charge' }).length
  return (
    <BkCard title={`Repairs${rows && rows.length ? ` · ${rows.length} container${rows.length === 1 ? '' : 's'}, ${nOpen} open` : ''}`}>
      <div data-testid="mnr-repairs" className="space-y-3">
        {err ? <p className="bk-note bk-note-warn">{err}</p> : rows === null ? <p className="bk-caption">Loading</p> : (<>
          {!shown.length && <p className="text-[13px] text-muted">No repairs on this booking. A container marked "damage: yes" on its empty return shows here on its own.</p>}
          {shown.map((x) => <RepairBlock key={x.container_id} containerId={x.container_id as string} no={shownNo(x.container_no)} size={x.size_type} r={byBox.get(x.container_id as string) ?? null}
            note={at === x.container_id && msg ? { text: msg, ok } : null} canEdit={canEdit} busy={busy === x.container_id} onSave={save} onUpload={upload} onView={view} />)}
          {canEdit && others.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-[13px]">
              <select aria-label="Container to add a repair for" className="bk-input !w-auto" value={pick} onChange={(e) => setPick(e.target.value)}>
                <option value="">Add a repair for another container</option>
                {others.map((x) => <option key={x.container_id} value={x.container_id as string}>{shownNo(x.container_no) ?? 'No number yet'} {x.size_type ?? ''}</option>)}
              </select>
              <button className="rounded-md border border-line px-3 py-1.5" disabled={!pick} onClick={() => { setAdded([...added, pick]); setPick('') }}>Add</button>
            </div>
          )}
        </>)}
        <p className="bk-caption">{canEdit ? 'Each change saves as you make it. The damage cost is what the line or depot bills for the repair. Settled needs the invoice number, the cost and who pays.' : 'You can see repairs here. Dhananjay or an Admin changes them.'}</p>
      </div>
    </BkCard>
  )
}

function RepairBlock({ containerId, no, size, r, note: said, canEdit, busy, onSave, onUpload, onView }: {
  containerId: string; no: string | null; size: string | null; r: RepairRow | null; note: { text: string; ok: boolean } | null; canEdit: boolean; busy: boolean
  onSave: (id: string, patch: Record<string, unknown>) => Promise<boolean>
  onUpload: (id: string, f: File, kind: 'repair-invoice' | 'repair-photo') => Promise<StoredFile | null>
  onView: (f: StoredFile) => Promise<void>
}) {
  const has = !!r?.repair_id
  const [cost, setCost] = useState(''); const [inv, setInv] = useState(''); const [note, setNote] = useState('')
  const key = `${r?.damage_cost ?? ''}|${r?.invoice_no ?? ''}|${r?.note ?? ''}`
  useEffect(() => { setCost(r?.damage_cost === null || r?.damage_cost === undefined ? '' : String(r.damage_cost)); setInv(r?.invoice_no ?? ''); setNote(r?.note ?? '') }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  const photos = (r?.photos ?? []) as StoredFile[]
  const dis = !canEdit || busy
  const s = r ? shownStatus(r) : 'none'
  const cur = (r?.currency ?? 'INR').toUpperCase()
  const save = (patch: Record<string, unknown>) => void onSave(containerId, patch)
  const field = 'text-[13px]', today = todayIst(), typed = readCost(cost)
  // a file taken off cannot be brought back from here
  const drop = (what: string, patch: Record<string, unknown>) => { if (window.confirm(`Remove ${what} from ${no ?? 'this container'}? It cannot be brought back.`)) save(patch) }
  return (
    <section className="rounded-lg border border-line p-3" aria-label={`Repair for ${no ?? 'container'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="bk-mono font-semibold">{no ?? 'No number yet'}</span><span className="bk-caption">{size}</span>
          {r?.damage && <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700">Damage on return</span>}
          {r?.empty_return_on && <span className="bk-caption">Empty back {bkDate(r.empty_return_on, true)}</span>}
          {!!r?.return_photos && <span className="bk-caption">{r.return_photos} return photo{r.return_photos === 1 ? '' : 's'} (Container info)</span>}
        </div>
        <span className={`text-[13px] font-semibold ${s === 'settled' || s === 'no_charge' ? 'text-emerald-700' : 'text-amber-700'}`}>{SHOWN_LABEL[s]}</span>
      </div>
      {said && !(said.ok && typed.problem) && <p role={said.ok ? 'status' : 'alert'} className={`mt-1 text-[13px] ${said.ok ? 'text-emerald-700' : 'text-red-700'}`}>{said.text}</p>}
      {r?.depot_remark && <p className="bk-caption mt-1">Depot noted: {r.depot_remark}</p>}
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className={field}><span className="bk-caption block">Repair status</span>
          <select aria-label={`Repair status, ${no ?? 'container'}`} className="bk-input w-full" disabled={dis} value={r?.status ?? ''}
            onChange={(e) => { if (e.target.value) save({ status: e.target.value }) }}>
            {!has && <option value="">Pick a status</option>}
            {REPAIR_STATUSES.map((v) => <option key={v} value={v}>{STATUS_LABEL[v]}</option>)}
          </select></label>
        <label className={field}><span className="bk-caption block">Who pays</span>
          <select aria-label={`Who pays, ${no ?? 'container'}`} className="bk-input w-full" disabled={dis} value={r?.charge_to ?? ''} onChange={(e) => save({ charge_to: e.target.value })}>
            <option value="">Not decided</option><option value="customer">Customer</option><option value="company">Our company</option>
          </select></label>
        <div className={field}><span className="bk-caption block">Damage cost</span>
          <div className="flex gap-1">
            <select aria-label={`Currency, ${no ?? 'container'}`} className="bk-input !w-20" disabled={dis} value={cur} onChange={(e) => save({ currency: e.target.value })}>
              {[...new Set([...CURRENCIES, cur])].map((c) => <option key={c}>{c}</option>)}
            </select>
            <input aria-label={`Damage cost, ${no ?? 'container'}`} className="bk-input w-full text-right" inputMode="decimal" disabled={dis} value={cost} placeholder="0"
              onChange={(e) => setCost(e.target.value)} aria-invalid={!!typed.problem}
              onBlur={() => { const n = typed.cost; if (!typed.problem && n !== costNum(r?.damage_cost)) save({ damage_cost: n === null ? '' : String(n) }) }} />
          </div>
          {typed.problem ? <span role="alert" className="block text-[12px] text-amber-700">{typed.problem}</span>
            : highCost(typed.cost, cur) && <span role="status" className="block text-[12px] text-amber-700">High for one container. Check the zeros.</span>}
          {costNum(r?.damage_cost) !== null && <span className="bk-caption">{amount(costNum(r?.damage_cost), cur)}</span>}
        </div>
        <label className={field}><span className="bk-caption block">Repaired on</span>
          <DateInput aria-label={`Repaired on, ${no ?? 'container'}`} value={r?.repaired_on ?? ''} max={today} disabled={dis} className="w-full" onChange={(v) => save({ repaired_on: v })} /></label>
        <label className={field}><span className="bk-caption block">Repair invoice no.</span>
          <input aria-label={`Repair invoice no., ${no ?? 'container'}`} className="bk-input w-full" maxLength={60} disabled={dis} value={inv} onChange={(e) => setInv(e.target.value)}
            onBlur={() => { if (inv.trim() !== (r?.invoice_no ?? '')) save({ invoice_no: inv }) }} /></label>
        <label className={field}><span className="bk-caption block">Invoice date</span>
          <DateInput aria-label={`Invoice date, ${no ?? 'container'}`} value={r?.invoice_date ?? ''} max={today} disabled={dis} className="w-full" onChange={(v) => save({ invoice_date: v })} /></label>
        <div className={`${field} sm:col-span-2`}><span className="bk-caption block">Invoice copy</span>
          {r?.invoice_file ? <span className="flex flex-wrap items-center gap-3"><button className="text-brand underline" onClick={() => void onView(r.invoice_file as StoredFile)}>{r.invoice_file.name}</button>
              {canEdit && <label className="cursor-pointer text-muted underline">Replace<input type="file" accept=".pdf,image/png,image/jpeg,image/webp" className="hidden" disabled={dis}
                onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; const st = await onUpload(containerId, f, 'repair-invoice'); if (st) save({ invoice_file: st }) }} /></label>}
              {canEdit && <button className="text-muted underline" disabled={dis} onClick={() => drop('the invoice copy', { invoice_file: null })}>Remove</button>}</span>
            : canEdit ? <label className="inline-block cursor-pointer rounded-md border border-line px-3 py-1.5 text-brand">Add invoice<input type="file" accept=".pdf,image/png,image/jpeg,image/webp" className="hidden" disabled={dis}
                onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; const st = await onUpload(containerId, f, 'repair-invoice'); if (st) save({ invoice_file: st }) }} /></label>
              : <span className="bk-muted">None</span>}
        </div>
      </div>
      <div className="mt-3 text-[13px]"><span className="bk-caption block">Repair photos ({photos.length} of 12)</span>
        <div className="flex flex-wrap items-center gap-2">
          {photos.map((p) => (
            <span key={p.path} className="inline-flex items-center gap-2 rounded-md border border-line px-2 py-1">
              <button className="text-brand underline" onClick={() => void onView(p)}>{p.name}</button>
              {canEdit && <button aria-label={`Remove ${p.name}`} className="text-muted" disabled={dis} onClick={() => drop(`the photo ${p.name}`, { photos: photos.filter((x) => x.path !== p.path) })}>×</button>}
            </span>
          ))}
          {canEdit && photos.length < 12 && <label className="cursor-pointer rounded-md border border-dashed border-line px-3 py-1.5 text-muted">Add photo
            <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" disabled={dis}
              onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; const st = await onUpload(containerId, f, 'repair-photo'); if (st) save({ photos: [...photos, st] }) }} /></label>}
          {!canEdit && !photos.length && <span className="bk-muted">None</span>}
        </div></div>
      <label className="mt-3 block text-[13px]"><span className="bk-caption block">Note</span>
        <input aria-label={`Repair note, ${no ?? 'container'}`} className="bk-input w-full" maxLength={1000} disabled={dis} value={note} onChange={(e) => setNote(e.target.value)}
          onBlur={() => { if (note.trim() !== (r?.note ?? '')) save({ note }) }} /></label>
    </section>
  )
}
