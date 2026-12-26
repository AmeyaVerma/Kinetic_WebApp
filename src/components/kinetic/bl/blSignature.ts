import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { callSignDocument } from '../../../lib/signDocument'
import { blFrontSheetCount } from '../../../lib/pdf/templates/BlFrontSheet'
import { blPdfBlob } from '../../../lib/pdf/blPdf'
import { ownPortAt } from '../../../lib/klOwnPorts'
import { readBlEdits } from '../../../lib/pdf/klBlEdits'
import type { PortRow } from '../../../lib/pdf/klBlNumber'
import { todayIst } from '../../../pages/kinetic/klHomeData'
import { useDataStore } from '../../../store/useDataStore'
import { buildKlBl, readSource, type KlBlRow } from './useKlBl'

/**
 * Our signature on a House BL goes on when an Admin approves it (SQL 3720, sign-document). The approving Admin's browser makes the PDF from the
 * BL as the database has it; the server signs it only on that Admin's own approval of exactly that BL, and keeps it. Nothing signed comes back here
 * before the BL is issued: signedBl() asks for it, and the server decides.
 */
export interface BlSignature {
  bl_id: string
  /** none: not approved as it is now; missing: approved, not signed; on: signed; amended: signed before an amendment; old: issued before this went by itself */
  state: 'none' | 'missing' | 'on' | 'amended' | 'old'
  by: string | null; at: string | null
  /** an Admin can put it on from here */ can_put: boolean
  /** the booking was changed after the issue, so the BL cannot be made again from it */ moved: boolean
  /** why the signed copy of an issued BL is not given out now */ hold: string | null
}
export interface BlSignatures { on: boolean; bls: BlSignature[] }

/** Where our signature stands on the booking's House BLs. Off (or an older database): everything is as it was, with the PIN. */
export function useBlSignatures(bookingId: string | undefined, /** read again when this changes */ key: unknown) {
  const [sigs, setSigs] = useState<BlSignatures>({ on: false, bls: [] })
  const reload = useCallback(async () => {
    if (!bookingId) return
    const { data } = await supabase.rpc('kl_bl_signatures', { p_booking: bookingId })
    if (data) setSigs(data as BlSignatures)
  }, [bookingId])
  useEffect(() => { void reload() }, [reload, key])
  return { sigs, reload }
}

async function ask(body: Record<string, unknown>): Promise<{ data: Record<string, unknown> } | { error: string }> {
  const { data, error } = await callSignDocument(body)
  if (!error) return { data: data as Record<string, unknown> }
  // the server says why in the answer itself; without one it was not reached
  const res = (error as { context?: unknown }).context
  const said = res instanceof Response ? ((await res.json().catch(() => null)) as { error?: string } | null)?.error : null
  return { error: !said ? 'The server could not be reached.' : said === 'Unknown action' ? 'Our signature does not go on by itself yet. Use More, Signing.' : said }
}

const base64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(String(r.result).split(',')[1] ?? '')
  r.onerror = () => reject(new Error('read'))
  r.readAsDataURL(blob)
})

/** The BL as the database has it now: everything is read again, and nothing old or half read is ever signed. */
async function freshBl(blId: string) {
  const { data } = await supabase.from('bls').select('booking_id').eq('id', blId).maybeSingle()
  const bookingId = (data as { booking_id: string } | null)?.booking_id
  const had = useDataStore.getState().bookings.find((b) => b.dbId === bookingId)
  await useDataStore.getState().fetchBookings()
  const booking = useDataStore.getState().bookings.find((b) => b.dbId === bookingId)
  if (!bookingId || !booking || booking === had) throw new Error('read') // every successful reading makes new rows
  const [l, p, source] = await Promise.all([supabase.from('bls').select('*').eq('id', blId).maybeSingle(), supabase.from('sea_ports').select('id, name, code'), readSource(booking)])
  if (!l.data || p.error || !p.data?.length) throw new Error('read')
  if (booking.podAgentId && !source.agent && !ownPortAt(source.ownPorts, booking.pod, booking.bookingDate?.slice(0, 10) || todayIst())) throw new Error('read')
  const row = l.data as KlBlRow
  return { row, snap: buildKlBl(row, source, p.data as (PortRow & { id: string })[], { edits: readBlEdits(row.current_fields), issuedAt: row.issued_at }) }
}

/** on: our signature is on it. off: it does not go on this BL by itself (a Master BL, or switched off). not: why, in plain words; the approval stands. */
export interface Put { state: 'on' | 'off' | 'not'; why: string }
/** After an Admin's approval, or on "Put our signature on". */
export async function putSignature(blId: string): Promise<Put> {
  const not = (why: string): Put => ({ state: 'not', why })
  try {
    const { data, error } = await supabase.rpc('kl_bl_sign_start', { p_bl: blId })
    if (error) return not(error.message)
    const s = data as { state: string; signoff?: string }
    if (s.state !== 'missing') return { state: s.state === 'on' ? 'on' : 'off', why: '' }
    const { row, snap } = await freshBl(blId)
    const pdf = await base64(await blPdfBlob(snap))
    const scanPdf = row.bl_type === 'Original' ? await base64(await blPdfBlob({ ...snap, printMode: 'Scan' })) : undefined
    const r = await ask({ action: 'sign_approved', blId, signoffId: s.signoff, frontSheets: blFrontSheetCount(snap), pdf, scanPdf })
    return 'error' in r ? not(r.error) : { state: 'on', why: '' }
  } catch (e) {
    return not(e instanceof Error && /backside/.test(e.message) ? e.message : 'The BL could not be read just now.')
  }
}

/** The signed file of an issued BL, or why it is not given. */
export async function signedBl(blId: string, scan = false): Promise<{ blob: Blob } | { why: string }> {
  const r = await ask({ action: 'signed_copy', blId, scan })
  if ('error' in r) return { why: r.error }
  const bin = atob(String(r.data.pdf ?? '')), bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes.length ? { blob: new Blob([bytes], { type: 'application/pdf' }) } : { why: 'The server could not be reached.' }
}

const NO_COPY: Record<BlSignature['state'], string> = {
  none: 'This BL has no copy with our signature.', on: '',
  missing: 'Our signature is not on this BL yet. An Admin presses Put our signature on, then it can go.',
  amended: 'The amended BL is signed with the PIN. An Admin signs it under More, Signing, and sends it from there.',
  old: 'This BL is signed with the PIN. An Admin signs it under More, Signing, and sends it from there.',
}
/** Why an issued House BL cannot go to the customer from the check list; null = it can. */
export const noCustomerCopy = (state: BlSignature['state'] | null, moved = false): string | null =>
  !state || state === 'on' ? null : state === 'missing' && moved ? 'The booking was changed after the issue, so this BL is signed with the PIN. An Admin signs it under More, Signing, and sends it from there.' : NO_COPY[state]
/**
 * The issued BL as the customer gets it (docs/KINETIC_PORTAL_RULES.md): always the signed file while our signature goes on by itself, asked again at the moment of sending.
 * Throws with the reason when that file cannot be given, so nothing unsigned goes out in its place. null: signing is switched off, so the kept copy is what there is.
 */
export async function customerCopy(bookingId: string, blId: string, scan: boolean): Promise<Blob | null> {
  const { data, error } = await supabase.rpc('kl_bl_signatures', { p_booking: bookingId })
  if (error?.code === 'PGRST202') return null
  if (error || !data) throw new Error('Nothing was sent: the signature of this BL could not be checked just now. Try again.')
  const sigs = data as BlSignatures
  if (!sigs.on) return null
  const sig = sigs.bls.find((b) => b.bl_id === blId), why = noCustomerCopy(sig?.state ?? 'none', sig?.moved)
  if (why) throw new Error(`Nothing was sent. ${why}`)
  const r = await signedBl(blId, scan)
  if ('why' in r) throw new Error(`Nothing was sent, because the signed copy is not given: ${r.why}`)
  return r.blob
}

/** A kept copy opened from a list of files: the signed one when it is the copy the BL was issued as; null when there is none, so the kept file opens as before. */
export async function signedKeptCopy(bookingId: string, blNumber: string, versionId: string): Promise<{ blob: Blob } | { why: string } | null> {
  const [l, v, s] = await Promise.all([
    supabase.from('bls').select('id').eq('booking_id', bookingId).eq('bl_number', blNumber).in('status', ['Issued', 'Released']).maybeSingle(),
    supabase.from('document_versions').select('id').eq('booking_id', bookingId).eq('doc_type', 'bl').eq('equipment_group', blNumber).order('version', { ascending: false }).limit(1).maybeSingle(),
    supabase.rpc('kl_bl_signatures', { p_booking: bookingId }),
  ])
  const id = (l.data as { id: string } | null)?.id
  if (!id || (v.data as { id: string } | null)?.id !== versionId || (s.data as BlSignatures | null)?.bls.find((b) => b.bl_id === id)?.state !== 'on') return null
  return signedBl(id)
}
