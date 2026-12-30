import { signedBl, type BlSignatures } from '../../components/kinetic/bl/blSignature'
import { AGENT_BUCKET, putAgentFile } from '../../lib/klAgentPortal'
import type { BlSnapshot } from '../../lib/pdf/blSnapshot'
import { supabase } from '../../lib/supabaseClient'
import { klRpc } from './klRelease'
import { sailed, type TdrCall } from './klTdr'

/** The TDR of one vessel call: what the database says, the BL copies, and Send (SQL 3842). */
export async function loadTdrs(from: string): Promise<{ rows: TdrCall[]; missing: boolean; error: string | null }> {
  const r = await klRpc('kl_tdr_list', { p_from: from })
  const rows = (r.data as TdrCall[] | null) ?? []
  // a BL made outside the ERP has its number on the booking only
  const none = [...new Set(rows.flatMap((c) => c.bls.filter((b) => !b.bl_id).map((b) => b.booking_id)))]
  if (none.length) {
    const { data } = await supabase.from('bookings').select('id, hbl_no').in('id', none)
    const no = new Map(((data as { id: string; hbl_no: string | null }[] | null) ?? []).map((b) => [b.id, b.hbl_no?.trim() || null]))
    for (const c of rows) for (const b of c.bls) if (!b.bl_id) b.hbl_no = no.get(b.booking_id) ?? null
  }
  return { rows, missing: r.missing, error: r.error }
}

/** note: the copy goes without our signature, and why. why: there is no copy. */
export type BlCopy = { blob: Blob; name: string; note: string | null } | { why: string }
const AGAIN = 'The BL could not be read just now. Try again.'
/**
 * The copy of one issued House BL for the agent at the POD. Of an Original the scan copy; the originals are paper. With our signature where that file is given;
 * a BL whose invoice is not paid is not asked for here (copyGoes). Where the signed file is held for another reason,
 * such as freight this agent still has to collect, the kept copy goes and staff read that it is not signed.
 */
export async function blCopy(bookingId: string, blId: string): Promise<BlCopy> {
  try {
    const [l, g] = await Promise.all([supabase.from('bls').select('bl_number, bl_type').eq('id', blId).maybeSingle(), supabase.rpc('kl_bl_signatures', { p_booking: bookingId })])
    const b = l.data as { bl_number: string | null; bl_type: string } | null
    if (l.error || !b || (g.error && g.error.code !== 'PGRST202')) return { why: AGAIN }
    const scan = b.bl_type === 'Original', name = `${b.bl_number}_${b.bl_type.toUpperCase()}${scan ? '_SCAN' : ''}.pdf`
    const sigs = g.data as BlSignatures | null, sig = sigs?.bls.find((x) => x.bl_id === blId)
    let note: string | null = null
    if (sigs?.on && sig?.state === 'on') {
      const r = await signedBl(blId, scan)
      if ('blob' in r) return { blob: r.blob, name, note }
      if (/could not be reached/.test(r.why)) return { why: `${r.why} Try again.` }
      note = r.why
    } else if (sigs?.on) note = 'It does not carry our signature in the ERP.'
    const kept = await supabase.from('document_versions').select('snapshot').eq('booking_id', bookingId).eq('doc_type', 'bl').in('equipment_group', [b.bl_number ?? '', '']).order('version', { ascending: false }).limit(1).maybeSingle()
    if (kept.error) return { why: AGAIN }
    const snap = (kept.data as { snapshot: BlSnapshot } | null)?.snapshot
    if (!snap) return { why: 'The ERP has no issued copy of this BL.' }
    if (snap.blNumber && b.bl_number && snap.blNumber !== b.bl_number) return { why: 'The ERP has no issued copy of this BL.' }
    const { blPdfBlob } = await import('../../lib/pdf/blPdf')
    return { blob: await blPdfBlob(scan ? { ...snap, printMode: 'Scan' } : snap), name, note }
  } catch { return { why: 'The copy could not be made just now. Try again.' } }
}

export interface TdrSent { mail: 'queued' | 'not sent'; version: number }
/** Saves the files, then sends. When it is refused, the files that were saved are taken away again. */
export async function sendTdr(tenant: string, call: TdrCall, tdr: Blob, copies: { bl_id: string; blob: Blob; name: string }[], mailTo: string): Promise<{ done: TdrSent } | { error: string }> {
  const id = crypto.randomUUID(), dir = `${tenant}/agent-tdr/${id}`
  const files = [{ bl_id: null as string | null, path: `${dir}/tdr.pdf`, file_name: tdrFileName(call), blob: tdr }, ...copies.map((c) => ({ bl_id: c.bl_id as string | null, path: `${dir}/${c.bl_id}.pdf`, file_name: c.name, blob: c.blob }))]
  const put: string[] = []
  const undo = () => { if (put.length) void supabase.storage.from(AGENT_BUCKET).remove(put) }
  for (const f of files) {
    const e = await putAgentFile(f.path, new Blob([f.blob], { type: 'application/pdf' }))
    if (e) { undo(); return { error: `Nothing was sent. ${e}` } }
    put.push(f.path)
  }
  const r = await klRpc('kl_tdr_send', { p_id: id, p_key: call.key, p_docs: files.map(({ bl_id, path, file_name }) => ({ bl_id, path, file_name })), p_mail_to: mailTo.trim() })
  if (r.missing || r.error) { undo(); return { error: r.error ?? 'Sending a TDR is not switched on yet.' } }
  return { done: (r.data as TdrSent | null) ?? { mail: 'not sent', version: 1 } }
}
export const tdrFileName = (c: TdrCall) => `TDR ${[c.vessel, c.voyage, c.pol, sailed(c)].filter(Boolean).join(' ')}.pdf`.replace(/[\\/:*?"<>|]+/g, '-')
