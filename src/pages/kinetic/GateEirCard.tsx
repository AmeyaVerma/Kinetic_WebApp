import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Camera, FileText, X } from 'lucide-react'
import { Card, CardHeader } from '../../components/ui/Card'
import { Chip } from '../../components/ui/Chip'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { DateInput } from '../../components/ui/DateInput'
import { MasterPicker } from '../../components/masters/MasterPicker'
import { useAuthStore } from '../../store/useAuthStore'
import { supabase } from '../../lib/supabaseClient'
import { fmtDateTime } from '../../lib/dates'
import { displayContainerNo } from '../../lib/klDomain'
import { loadDepots, type ChargeTo } from './klMnr'
import {
  GATE_LABEL, cancelEir, dropUnsaved, fileUrl, loadBoxEirs, openEstimateFromEir, saveEir, uploadEirFile,
  type EirDraft, type GateEir, type StoredFile,
} from './klGateEir'

/**
 * Depot gate photos and EIR on the box page (Siddharth 21 Dec, SQL 2511). Each gate in or out at a depot gets its EIR no.,
 * the EIR scan and photos. A damaged gate-in has a button to open the repair estimate, which then goes to Admin with the
 * photos on the M&R job card. Filling a booking fills the booking's own box date when it is blank (in sync with Lifecycle).
 */
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)
const nowIstTime = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(11, 16)
const istParts = (iso: string) => { const d = new Date(new Date(iso).getTime() + 5.5 * 3600_000).toISOString(); return { day: d.slice(0, 10), time: d.slice(11, 16) } }

interface BookingOpt { id: string; ref: string; direction: string | null }

export function GateEirCard({ box, mayWrite, onChanged }: {
  box: { id: string; containerNo: string; depotId: string | null; bookingId: string | null; bookingRef: string | null; fleetStatus: string | null }
  /** Admin, M&R or the equipment tick. Others only look. */
  mayWrite: boolean
  /** Called after a save, so the box page reloads its history. */
  onChanged?: () => void
}) {
  const [res, setRes] = useState<{ eirs: GateEir[]; missing: boolean; error: string | null } | null>(null)
  const [depots, setDepots] = useState<Map<string, string>>(new Map())
  const [bookings, setBookings] = useState<BookingOpt[]>([])
  const [editing, setEditing] = useState<GateEir | 'new' | null>(null)
  const [cancelling, setCancelling] = useState<GateEir | null>(null)
  const [estimating, setEstimating] = useState<GateEir | null>(null)
  const [msg, setMsg] = useState('')
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => { setTick((n) => n + 1); onChanged?.() }, [onChanged])

  useEffect(() => {
    let alive = true
    void loadBoxEirs(box.id).then((r) => { if (alive) setRes(r) })
    void loadDepots().then((d) => { if (alive) setDepots(new Map(d.map((x) => [x.id, x.name]))) })
    return () => { alive = false }
  }, [box.id, tick])

  // Bookings this box has been on (its moves and its EIRs), the current one first, for the booking picker
  useEffect(() => {
    let alive = true
    void (async () => {
      const ev = await supabase.from('container_events').select('booking_id').eq('container_id', box.id).not('booking_id', 'is', null).order('event_at', { ascending: false }).limit(50)
      const ids = [...new Set([box.bookingId, ...((ev.data ?? []) as { booking_id: string }[]).map((r) => r.booking_id), ...(res?.eirs ?? []).map((e) => e.bookingId)].filter(Boolean) as string[])].slice(0, 20)
      if (!ids.length) { if (alive) setBookings([]); return }
      const b = await supabase.from('bookings').select('id, booking_ref, direction').in('id', ids)
      const byId = new Map(((b.data ?? []) as { id: string; booking_ref: string | null; direction: string | null }[]).map((x) => [x.id, x]))
      if (alive) setBookings(ids.map((id) => byId.get(id)).filter(Boolean).map((x) => ({ id: x!.id, ref: x!.booking_ref ?? 'Booking', direction: x!.direction })))
    })()
    return () => { alive = false }
  }, [box.id, box.bookingId, res])

  const live = (res?.eirs ?? []).filter((e) => !e.cancelledAt)
  const lastIn = live.find((e) => e.direction === 'in')
  const bookingRef = (id: string | null) => (id ? bookings.find((b) => b.id === id)?.ref ?? null : null)

  if (res?.missing) {
    return (
      <Card>
        <CardHeader title="Gate photos and EIR" />
        <p className="px-5 pb-5 text-fs-body text-text-muted">Gate EIRs switch on once SQL 2511 is run on the database.</p>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader title="Gate photos and EIR"
        tag={lastIn ? <Chip variant={lastIn.condition === 'damaged' ? 'hold' : 'delivered'}>Last gate-in {lastIn.condition}</Chip> : undefined}
        action={mayWrite ? <Button size="sm" onClick={() => setEditing('new')}><Camera size={14} /> Add gate EIR</Button> : undefined} />
      <div className="px-5 pb-5">
        {msg && <p className="mb-3 rounded-card bg-surface-head px-3 py-2 text-fs-body text-text">{msg}</p>}
        {res === null ? <p className="text-fs-body text-text-muted">Loading…</p>
          : res.error ? <p className="text-fs-body text-chip-hold-fg">{res.error}</p>
          : !res.eirs.length ? <p className="text-fs-body text-text-muted">No gate EIR yet. Add one when the box goes in or out of a depot, with the EIR and photos of its condition.</p>
          : (
            <ul className="space-y-3">
              {res.eirs.map((e) => (
                <li key={e.id} className={`rounded-card border border-border p-3 ${e.cancelledAt ? 'opacity-60' : ''}`}>
                  <div className="flex flex-wrap items-center gap-2 text-fs-body">
                    <span className={`font-medium text-text ${e.cancelledAt ? 'line-through' : ''}`}>{GATE_LABEL[e.direction]}</span>
                    <span className="text-text-2">{fmtDateTime(e.gateAt)}</span>
                    {e.depotId && <span className="text-text-2">· {depots.get(e.depotId) ?? 'Depot'}</span>}
                    {e.eirNo && <span className="font-mono text-text-2">· EIR {e.eirNo}</span>}
                    {bookingRef(e.bookingId) && <span className="text-text-2">· {bookingRef(e.bookingId)}</span>}
                    <Chip variant={e.condition === 'damaged' ? 'hold' : 'delivered'}>{e.condition === 'damaged' ? 'Damaged' : 'Sound'}</Chip>
                    {e.estimateId && <Link to="/mnr" className="text-fs-caption text-accent hover:underline">Repair estimate opened</Link>}
                  </div>
                  {(e.sealNo || e.remark) && <p className="mt-1 text-fs-caption text-text-muted">{[e.sealNo ? `Seal ${e.sealNo}` : null, e.remark].filter(Boolean).join(' · ')}</p>}
                  {e.cancelledAt && <p className="mt-1 text-fs-caption text-text-muted">Cancelled{e.cancelReason ? `: ${e.cancelReason}` : ''}</p>}
                  <FileStrip photos={e.photos} eir={e.eirFile} />
                  <p className="mt-2 text-fs-caption text-text-muted">Added by {e.createdByName ?? 'staff'} {fmtDateTime(e.createdAt)}</p>
                  {mayWrite && !e.cancelledAt && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {e.direction === 'in' && e.condition === 'damaged' && !e.estimateId && <Button size="sm" onClick={() => setEstimating(e)}>Open repair estimate</Button>}
                      <Button size="sm" variant="secondary" onClick={() => setEditing(e)}>Change</Button>
                      {!e.estimateId && <Button size="sm" variant="ghost" onClick={() => setCancelling(e)}>Cancel</Button>}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
      </div>

      {editing && (
        <EirForm box={box} initial={editing === 'new' ? null : editing} bookings={bookings} depots={depots}
          onClose={() => setEditing(null)}
          onSaved={(text, saved) => {
            setEditing(null); setMsg(text); reload()
            // a new damaged gate-in goes straight on to the repair estimate
            if (saved && saved.direction === 'in' && saved.condition === 'damaged' && !saved.estimateId && editing === 'new') setEstimating(saved)
          }} />
      )}
      {cancelling && <CancelModal eir={cancelling} onClose={() => setCancelling(null)} onDone={() => { setCancelling(null); setMsg('EIR cancelled.'); reload() }} />}
      {estimating && (
        <EstimateModal eir={estimating} containerNo={box.containerNo} fleetStatus={box.fleetStatus} onClose={() => setEstimating(null)}
          onDone={(t) => { setEstimating(null); setMsg(t); reload() }} />
      )}
    </Card>
  )
}

/** Photo thumbnails and the EIR scan of one gate EIR. Tap a photo to see it full size. */
export function FileStrip({ photos, eir }: { photos: StoredFile[]; eir: StoredFile | null }) {
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [big, setBig] = useState<string | null>(null), [noLink, setNoLink] = useState(false)
  useEffect(() => {
    let alive = true
    void Promise.all(photos.map(async (p) => [p.path, await fileUrl(p.path)] as const)).then((xs) => {
      if (alive) setUrls(Object.fromEntries(xs.filter(([, u]) => u) as [string, string][]))
    })
    return () => { alive = false }
  }, [photos])
  if (!photos.length && !eir) return null
  const openScan = async () => { if (!eir) return; const u = await fileUrl(eir.path); if (u) window.open(u, '_blank', 'noopener'); setNoLink(!u) }
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      {photos.map((p) => (
        <button key={p.path} type="button" onClick={() => setBig(urls[p.path] ?? null)} className="h-16 w-16 overflow-hidden rounded-card border border-border bg-surface-head" aria-label={`Photo ${p.name}`}>
          {urls[p.path] ? <img src={urls[p.path]} alt={p.name} className="h-full w-full object-cover" loading="lazy" /> : null}
        </button>
      ))}
      {eir && <button type="button" onClick={() => void openScan()} className="inline-flex items-center gap-1 rounded-btn border border-border px-2 py-1 text-fs-caption text-text-2 hover:bg-surface-head"><FileText size={13} /> EIR scan</button>}
      {noLink && <span role="alert" className="text-fs-caption text-danger">The file could not be opened just now. Try again.</span>}
      {big && (
        <div role="dialog" aria-label="Photo" className="fixed inset-0 z-[80] flex items-center justify-center bg-black/80 p-4" onClick={() => setBig(null)}>
          <img src={big} alt="Gate photo" className="max-h-full max-w-full rounded-card" />
          <button type="button" aria-label="Close" className="absolute right-4 top-4 rounded-full bg-white/90 p-1.5 text-black" onClick={() => setBig(null)}><X size={18} /></button>
        </div>
      )}
    </div>
  )
}

/** Fleet states in which a box is not ready to go out */
const REPAIR = new Set(['damaged', 'empty_returned'])

function EirForm({ box, initial, bookings, depots, onClose, onSaved }: {
  box: { id: string; containerNo: string; depotId: string | null; bookingId: string | null; fleetStatus: string | null }
  initial: GateEir | null; bookings: BookingOpt[]; depots: Map<string, string>
  onClose: () => void; onSaved: (msg: string, saved: GateEir | null) => void
}) {
  const tenantId = useAuthStore((s) => s.activeCompanyId)
  const start = initial ? istParts(initial.gateAt) : { day: todayIst(), time: nowIstTime() }
  // nothing is chosen on a new EIR: a gate or a condition nobody looked at must not be saved
  const [d, setD] = useState<Omit<EirDraft, 'direction' | 'condition'> & { direction: EirDraft['direction'] | null; condition: EirDraft['condition'] | null }>({
    direction: initial?.direction ?? null, gateOn: start.day, gateTime: start.time,
    depotId: initial ? initial.depotId : box.depotId, bookingId: initial ? initial.bookingId : box.bookingId,
    eirNo: initial?.eirNo ?? '', condition: initial?.condition ?? null, sealNo: initial?.sealNo ?? '', remark: initial?.remark ?? '',
    photos: initial?.photos ?? [], eirFile: initial?.eirFile ?? null,
  })
  const [depotName, setDepotName] = useState(d.depotId ? depots.get(d.depotId) ?? '' : '')
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(0)
  const [err, setErr] = useState('')
  // files uploaded in this form and not yet saved on the EIR: removed again if the form is closed
  const fresh = useRef<StoredFile[]>([])
  const photoIn = useRef<HTMLInputElement>(null)
  const scanIn = useRef<HTMLInputElement>(null)
  const set = (p: Partial<typeof d>) => setD((x) => ({ ...x, ...p }))
  const booking = bookings.find((b) => b.id === d.bookingId)
  const fillsKey = booking ? (d.direction === 'out' && booking.direction !== 'Import' ? 'Empty picked up from depot'
    : d.direction === 'in' && booking.direction === 'Import' ? 'Empty returned at destination depot' : null) : null

  const add = async (files: FileList | null, kind: 'photo' | 'eir') => {
    if (!files?.length) return
    if (!tenantId) { setErr('Sign in again to upload.'); return }
    setErr(''); setUploading((n) => n + files.length)
    for (const f of Array.from(files)) {
      const r = await uploadEirFile(tenantId, box.id, f, kind)
      setUploading((n) => n - 1)
      if (r.error || !r.file) { setErr(r.error ?? 'Upload failed.'); continue }
      fresh.current.push(r.file)
      if (kind === 'photo') setD((x) => ({ ...x, photos: [...x.photos, r.file!] }))
      else setD((x) => ({ ...x, eirFile: r.file }))
    }
  }
  const close = () => { void dropUnsaved(fresh.current); onClose() }
  const save = async () => {
    const { direction, condition } = d
    if (!direction || !condition) { setErr(!direction && !condition ? 'Choose Gate in or Gate out, and Sound or Damaged.' : !direction ? 'Choose Gate in or Gate out.' : 'Choose Sound or Damaged.'); return }
    if (d.condition === 'damaged' && !d.photos.length) { setErr('Add at least one photo of the damage.'); return }
    setBusy(true); setErr('')
    const r = await saveEir(initial?.id ?? null, box.id, { ...d, direction, condition })
    setBusy(false)
    if (r.error || !r.id) { setErr(r.error ?? 'Not saved.'); return }
    // files dropped from the form after upload are no longer needed
    const kept = new Set([...d.photos.map((p) => p.path), d.eirFile?.path].filter(Boolean))
    const gone = [...fresh.current, ...(initial?.photos ?? []), ...(initial?.eirFile ? [initial.eirFile] : [])].filter((f) => !kept.has(f.path))
    void dropUnsaved(gone)
    fresh.current = []
    const saved: GateEir = {
      id: r.id, containerId: box.id, direction, gateAt: new Date().toISOString(), depotId: d.depotId, bookingId: d.bookingId,
      eirNo: d.eirNo || null, condition, sealNo: d.sealNo || null, remark: d.remark || null, eirFile: d.eirFile, photos: d.photos,
      estimateId: initial?.estimateId ?? null, createdByName: null, createdAt: new Date().toISOString(), cancelledAt: null, cancelReason: null,
    }
    onSaved(`${GATE_LABEL[direction]} EIR ${initial ? 'changed' : 'saved'} for ${displayContainerNo(box.containerNo)}${fillsKey ? `. ${booking?.ref}: "${fillsKey}" filled if it was blank.` : '.'}`, saved)
  }

  const input = 'w-full rounded-input border border-border bg-surface px-3 py-2 text-fs-body text-text'
  const label = 'block text-fs-caption text-text-muted'
  return (
    <Modal open onClose={close} wide title={initial ? 'Change gate EIR' : 'Add gate EIR'} subtitle={displayContainerNo(box.containerNo)}
      footer={<div className="flex items-center justify-end gap-2">
        {uploading > 0 && <span className="mr-auto text-fs-caption text-text-muted">Uploading {uploading}…</span>}
        <Button variant="secondary" onClick={close}>Cancel</Button>
        <Button disabled={busy || uploading > 0} className="disabled:opacity-50" onClick={() => void save()}>{d.condition === 'damaged' && d.direction === 'in' && !initial ? 'Save and open estimate' : 'Save EIR'}</Button>
      </div>}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className={label}>Gate *
          <div className="mt-1 flex gap-2">
            {(['in', 'out'] as const).map((k) => (
              <button key={k} type="button" aria-pressed={d.direction === k} onClick={() => set({ direction: k })}
                className={`flex-1 rounded-btn border px-3 py-2 text-fs-body ${d.direction === k ? 'border-primary bg-primary text-white' : 'border-border text-text-2 hover:bg-surface-head'}`}>{GATE_LABEL[k]}</button>
            ))}
          </div>
        </div>
        <div className={label}>Condition *
          <div className="mt-1 flex gap-2">
            {(['sound', 'damaged'] as const).map((k) => (
              <button key={k} type="button" aria-pressed={d.condition === k} onClick={() => set({ condition: k })} disabled={!!initial?.estimateId && k === 'sound'}
                className={`flex-1 rounded-btn border px-3 py-2 text-fs-body disabled:opacity-40 ${d.condition === k ? (k === 'damaged' ? 'border-chip-hold-fg bg-chip-hold-bg text-chip-hold-fg' : 'border-primary bg-primary text-white') : 'border-border text-text-2 hover:bg-surface-head'}`}>{k === 'sound' ? 'Sound' : 'Damaged'}</button>
            ))}
          </div>
        </div>
        {d.direction === 'out' && REPAIR.has(box.fleetStatus ?? '') && <p role="status" className="text-fs-caption text-warning sm:col-span-2">Fleet has this box {box.fleetStatus === 'damaged' ? 'in repair' : 'back empty, not surveyed yet'}. Check before it goes out.</p>}
        <label className={label}>Gate date<DateInput value={d.gateOn} onChange={(v) => set({ gateOn: v })} className="mt-1" aria-label="Gate date" /></label>
        <label className={label}>Time (IST)<input type="time" className={`${input} mt-1`} value={d.gateTime} onChange={(e) => set({ gateTime: e.target.value })} /></label>
        <label className={label}>Depot
          <div className="mt-1"><MasterPicker master="empty_yard" value={depotName} placeholder="Search or add a depot"
            onPick={(p) => { if (p.id) { set({ depotId: p.id }); setDepotName(p.name) } }} onClear={() => { set({ depotId: null }); setDepotName('') }} /></div>
        </label>
        <label className={label}>EIR no.<input className={`${input} mt-1`} value={d.eirNo} onChange={(e) => set({ eirNo: e.target.value })} placeholder="As on the depot's EIR" /></label>
        <label className={label}>Booking
          <select className={`${input} mt-1`} value={d.bookingId ?? ''} onChange={(e) => set({ bookingId: e.target.value || null })}>
            <option value="">No booking (repositioning or off-hire)</option>
            {bookings.map((b) => <option key={b.id} value={b.id}>{b.ref}{b.direction ? ` · ${b.direction}` : ''}</option>)}
          </select>
          {fillsKey && <span className="mt-1 block">Fills "{fillsKey}" on {booking?.ref} if it is blank.</span>}
        </label>
        <label className={label}>Seal no.<input className={`${input} mt-1`} value={d.sealNo} onChange={(e) => set({ sealNo: e.target.value })} /></label>
        <label className={`${label} sm:col-span-2`}>Remark<input className={`${input} mt-1`} value={d.remark} onChange={(e) => set({ remark: e.target.value })}
          placeholder={d.condition === 'damaged' ? 'What the depot noted, e.g. dent on left side panel, door gasket torn' : 'Optional'} /></label>
      </div>

      <p className="mb-2 mt-4 text-fs-caption font-semibold uppercase tracking-wide text-text-muted">Photos{d.condition === 'damaged' ? ' (at least one)' : ''}</p>
      <div className="flex flex-wrap items-center gap-2">
        {d.photos.map((p) => (
          <span key={p.path} className="relative">
            <FileStrip photos={[p]} eir={null} />
            <button type="button" aria-label={`Remove ${p.name}`} onClick={() => set({ photos: d.photos.filter((x) => x.path !== p.path) })}
              className="absolute -right-1.5 top-0.5 rounded-full border border-border bg-surface p-0.5 text-text-muted hover:text-chip-hold-fg"><X size={12} /></button>
          </span>
        ))}
        <input ref={photoIn} type="file" accept="image/png,image/jpeg,image/webp" capture="environment" multiple className="hidden" onChange={(e) => { void add(e.target.files, 'photo'); e.target.value = '' }} />
        <Button size="sm" variant="secondary" onClick={() => photoIn.current?.click()}><Camera size={14} /> Take or add photos</Button>
      </div>
      <p className="mb-2 mt-4 text-fs-caption font-semibold uppercase tracking-wide text-text-muted">EIR scan</p>
      <div className="flex flex-wrap items-center gap-2 text-fs-body">
        {d.eirFile ? <>
          <span className="inline-flex items-center gap-1 text-text"><FileText size={14} /> {d.eirFile.name}</span>
          <button type="button" className="text-fs-caption text-text-muted hover:text-chip-hold-fg" onClick={() => set({ eirFile: null })}>Remove</button>
        </> : <>
          <input ref={scanIn} type="file" accept="application/pdf,image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { void add(e.target.files, 'eir'); e.target.value = '' }} />
          <Button size="sm" variant="secondary" onClick={() => scanIn.current?.click()}><FileText size={14} /> Attach EIR (PDF or photo)</Button>
        </>}
      </div>
      {err && <p className="mt-3 text-fs-body text-chip-hold-fg">{err}</p>}
    </Modal>
  )
}

function CancelModal({ eir, onClose, onDone }: { eir: GateEir; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <Modal open onClose={onClose} title="Cancel this EIR" subtitle={`${GATE_LABEL[eir.direction]} ${fmtDateTime(eir.gateAt)}. It stays on the box, struck through.`}
      footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Back</Button>
        <Button disabled={busy || !reason.trim()} className="disabled:opacity-50" onClick={async () => {
          setBusy(true); const e = await cancelEir(eir.id, reason); setBusy(false)
          if (e) setErr(e); else onDone()
        }}>Cancel EIR</Button></div>}>
      <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} placeholder="Reason (required)"
        className="w-full rounded-input border border-border bg-surface px-3 py-2 text-fs-body text-text" />
      {err && <p className="mt-2 text-fs-body text-chip-hold-fg">{err}</p>}
    </Modal>
  )
}

function EstimateModal({ eir, containerNo, fleetStatus, onClose, onDone }: { eir: GateEir; containerNo: string; fleetStatus: string | null; onClose: () => void; onDone: (msg: string) => void }) {
  const [damage, setDamage] = useState(eir.remark ?? '')
  const [estRef, setEstRef] = useState('')
  const [chargeTo, setChargeTo] = useState<ChargeTo>(eir.bookingId ? 'customer' : 'kinetic')
  const [chargeName, setChargeName] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const notBack = useMemo(() => !!fleetStatus && !['damaged', 'empty_returned'].includes(fleetStatus), [fleetStatus])
  const input = 'w-full rounded-input border border-border bg-surface px-3 py-2 text-fs-body text-text'
  const label = 'block text-fs-caption text-text-muted'
  return (
    <Modal open onClose={onClose} title="Open repair estimate" subtitle={`${displayContainerNo(containerNo)} · from the gate-in EIR${eir.eirNo ? ` ${eir.eirNo}` : ''}`}
      footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Later</Button>
        <Button disabled={busy || !damage.trim()} className="disabled:opacity-50" onClick={async () => {
          setBusy(true); setErr('')
          const r = await openEstimateFromEir(eir.id, damage, chargeTo, chargeName, estRef)
          setBusy(false)
          if (r.error) setErr(r.error); else onDone('Repair estimate opened on M&R with the gate photos. Add the depot\'s repair lines there, then send it to Admin.')
        }}>Open estimate</Button></div>}>
      {notBack && <p className="mb-3 rounded-card bg-surface-head px-3 py-2 text-fs-body text-text-2">The box is not shown as back at a depot yet. Record its empty return first, or the estimate will be refused.</p>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className={`${label} sm:col-span-2`}>Damage<input className={`${input} mt-1`} value={damage} onChange={(e) => setDamage(e.target.value)} placeholder="Side panel dent, door seal" /></label>
        <label className={label}>Depot's estimate no.<input className={`${input} mt-1`} value={estRef} onChange={(e) => setEstRef(e.target.value)} placeholder="If the depot sent one" /></label>
        <label className={label}>Charge to
          <select className={`${input} mt-1`} value={chargeTo} onChange={(e) => setChargeTo(e.target.value as ChargeTo)}>
            <option value="customer">Customer of the booking</option><option value="agent">Agent</option><option value="kinetic">Kinetic (wear and tear)</option>
          </select>
        </label>
        {chargeTo !== 'kinetic' && <label className={`${label} sm:col-span-2`}>Name to charge (left empty: the customer of the booking)
          <input className={`${input} mt-1`} value={chargeName} onChange={(e) => setChargeName(e.target.value)} /></label>}
      </div>
      <p className="mt-3 text-fs-caption text-text-muted">Admin sees the gate photos on the estimate when approving.</p>
      {err && <p className="mt-3 text-fs-body text-chip-hold-fg">{err}</p>}
    </Modal>
  )
}
