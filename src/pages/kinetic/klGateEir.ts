import { supabase } from '../../lib/supabaseClient'
import { klRpc } from './klRelease'
import type { ChargeTo } from './klMnr'

/**
 * Depot gate photos and EIR on each Kinetic box (Siddharth 21 Dec, SQL 2511). One record per gate move at a depot (in or out):
 * date, depot, EIR no., sound or damaged, seal, remark, the EIR scan and the gate photos. A damaged gate-in opens the M&R
 * repair estimate, which Admin approves with the photos in front of them. Files go to the private bucket container-files
 * under <company>/gate-eir/<container id>/ (company staff only).
 */
export interface StoredFile { path: string; name: string; type: string; size: number }
export type GateDir = 'in' | 'out'
export type GateCondition = 'sound' | 'damaged'

export interface GateEir {
  id: string; containerId: string; direction: GateDir; gateAt: string; depotId: string | null; bookingId: string | null
  eirNo: string | null; condition: GateCondition; sealNo: string | null; remark: string | null
  eirFile: StoredFile | null; photos: StoredFile[]; estimateId: string | null
  createdByName: string | null; createdAt: string; cancelledAt: string | null; cancelReason: string | null
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const toEir = (r: any): GateEir => ({
  id: r.id, containerId: r.container_id, direction: r.direction, gateAt: r.gate_at, depotId: r.depot_id, bookingId: r.booking_id,
  eirNo: r.eir_no, condition: r.condition, sealNo: r.seal_no, remark: r.remark, eirFile: r.eir_file ?? null,
  photos: Array.isArray(r.photos) ? r.photos : [], estimateId: r.estimate_id, createdByName: r.created_by_name, createdAt: r.created_at,
  cancelledAt: r.cancelled_at, cancelReason: r.cancel_reason,
})

const isMissingErr = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === '42P01' || e.code === 'PGRST205' || e.code === 'PGRST202' || /does not exist|schema cache/i.test(e.message ?? ''))

/** A box's EIRs, newest first. missing: SQL 2511 is not on this database yet. */
export async function loadBoxEirs(containerId: string): Promise<{ eirs: GateEir[]; missing: boolean; error: string | null }> {
  const { data, error } = await supabase.from('kl_gate_eirs').select('*').eq('container_id', containerId).order('gate_at', { ascending: false }).limit(200)
  if (isMissingErr(error)) return { eirs: [], missing: true, error: null }
  return { eirs: ((data ?? []) as unknown[]).map(toEir), missing: false, error: error ? error.message : null }
}

/** The EIRs an M&R job was opened from (for the job card, so Admin sees the photos while approving). */
export async function loadJobEirs(estimateId: string): Promise<GateEir[] | null> {
  const r = await klRpc('kl_mnr_eirs', { p_estimate: estimateId })
  if (r.missing || r.error) return null
  return ((r.data ?? []) as unknown[]).map(toEir)
}

export interface EirDraft {
  direction: GateDir; gateOn: string; gateTime: string; depotId: string | null; bookingId: string | null; eirNo: string
  condition: GateCondition; sealNo: string; remark: string; photos: StoredFile[]; eirFile: StoredFile | null
}

/** Date + time typed in IST -> ISO. */
export const istToIso = (day: string, time: string) => new Date(`${day}T${/^\d{2}:\d{2}$/.test(time) ? time : '12:00'}:00+05:30`).toISOString()

export async function saveEir(id: string | null, containerId: string, d: EirDraft): Promise<{ id: string | null; error: string | null }> {
  const r = await klRpc('kl_gate_eir_save', {
    p_id: id, p_container: containerId, p_direction: d.direction, p_gate_at: istToIso(d.gateOn, d.gateTime), p_depot: d.depotId,
    p_booking: d.bookingId, p_eir_no: d.eirNo || null, p_condition: d.condition, p_seal: d.sealNo || null, p_remark: d.remark || null,
    p_photos: d.photos, p_eir_file: d.eirFile,
  })
  if (r.missing) return { id: null, error: 'Gate EIRs are not switched on yet (SQL 2511).' }
  return { id: (r.data as string | null) ?? null, error: r.error }
}

export async function cancelEir(id: string, reason: string): Promise<string | null> {
  return (await klRpc('kl_gate_eir_cancel', { p_id: id, p_reason: reason })).error
}

export async function openEstimateFromEir(eirId: string, damage: string, chargeTo: ChargeTo, chargeName: string, estimateRef: string): Promise<{ id: string | null; error: string | null }> {
  const r = await klRpc('kl_mnr_open_from_eir', { p_eir: eirId, p_damage: damage, p_charge_to: chargeTo, p_charge_name: chargeName || null, p_estimate_ref: estimateRef || null })
  return { id: (r.data as string | null) ?? null, error: r.error }
}

// ── Files ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const BUCKET = 'container-files'
/** The files of an EIR made from an agent's gate move (SQL 3841) lie where the agent put them. */
const bucketOf = (path: string) => (path.split('/')[1] === 'agent-eir' ? 'ff-doc-files' : BUCKET)
export const MAX_BYTES = 10 * 1024 * 1024
export const PHOTO_OK = /^image\/(png|jpeg|webp)$/
export const SCAN_OK = /^(application\/pdf|image\/(png|jpeg|webp))$/

/** Phone photos are often 5-12 MB: shrink anything over 1.5 MB to a 2000 px JPEG before upload (keeps the depot's upload quick). */
export async function shrinkPhoto(file: File): Promise<File> {
  if (!PHOTO_OK.test(file.type) || file.size <= 1.5 * 1024 * 1024 || typeof createImageBitmap !== 'function') return file
  try {
    const bmp = await createImageBitmap(file)
    const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale)
    canvas.getContext('2d')?.drawImage(bmp, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.82))
    if (!blob || blob.size >= file.size) return file
    return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' })
  } catch { return file }
}

export async function uploadEirFile(tenantId: string, containerId: string, raw: File, kind: 'photo' | 'eir'): Promise<{ file: StoredFile | null; error: string | null }> {
  const file = kind === 'photo' ? await shrinkPhoto(raw) : raw
  if (!(kind === 'photo' ? PHOTO_OK : SCAN_OK).test(file.type)) return { file: null, error: kind === 'photo' ? 'Please use a PNG, JPG or WebP photo.' : 'Please use a PDF, PNG, JPG or WebP file for the EIR.' }
  if (file.size > MAX_BYTES) return { file: null, error: `${raw.name} is over 10 MB.` }
  const safe = file.name.replace(/[^\w.\- ]+/g, '_').slice(-80)
  const path = `${tenantId}/gate-eir/${containerId}/${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${safe}`
  const up = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type })
  if (up.error) return { file: null, error: up.error.message }
  return { file: { path, name: raw.name, type: file.type, size: file.size }, error: null }
}

const urlCache = new Map<string, { url: string; until: number }>()
/** Signed link (10 minutes) to look at one stored file. */
export async function fileUrl(path: string): Promise<string | null> {
  const hit = urlCache.get(path)
  if (hit && hit.until > Date.now()) return hit.url
  const { data } = await supabase.storage.from(bucketOf(path)).createSignedUrl(path, 600)
  if (!data?.signedUrl) return null
  urlCache.set(path, { url: data.signedUrl, until: Date.now() + 540_000 })
  return data.signedUrl
}

/** Removes uploaded files that were never saved on an EIR (the person cancelled the form). Best effort. */
export async function dropUnsaved(files: StoredFile[]) {
  if (files.length) await supabase.storage.from(BUCKET).remove(files.map((f) => f.path))
}

export const GATE_LABEL: Record<GateDir, string> = { in: 'Gate in', out: 'Gate out' }
