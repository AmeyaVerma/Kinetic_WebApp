import { supabase } from './supabaseClient'
import type { Booking } from './types'

/**
 * What was sent to the customer on a Kinetic NVOCC booking (SQL 3710): our BL draft and its answer, the BL, the arrival notice and the DO.
 * The PDF is made in the staff browser and saved apart, so the customer keeps exactly what was sent. The database decides what may go.
 */
export type SentSlot = 'HBL_DRAFT' | 'HBL' | 'CAN' | 'DO'
export interface SentDoc {
  id: string; bl_id: string | null; slot: SentSlot; version: number; file_name: string; storage_path: string; sent_at: string; sent_by_name: string | null; withdrawn_at: string | null
  status: 'Waiting' | 'Approved' | 'Correction' | 'Withdrawn' | null; decided_at: string | null; decided_by_name: string | null; correction: string | null
  decided_via: 'Portal' | 'Mail' | null; recorded_by_name: string | null
  /** the BL text changed after this draft was sent */ stale: boolean
}
type Err = { code?: string; message: string } | null
const say = (e: Err): string | null => (!e ? null : e.code === 'PGRST202' ? 'Sending to the customer is not switched on yet.' : e.message)

export const sentPath = (tenant: string, booking: string, id: string) => `${tenant}/portal-docs/${booking}/${id}.pdf`

/** The newest one of a slot that the customer still has. A BL draft or BL belongs to one BL of the booking. */
export function newestSent(rows: SentDoc[], slot: SentSlot, blId: string | null = null): SentDoc | null {
  return rows.filter((r) => r.slot === slot && !r.withdrawn_at && r.status !== 'Withdrawn' && (blId === null || r.bl_id === blId)).sort((a, b) => b.version - a.version)[0] ?? null
}
/** The customer said yes to the BL as it stands now. */
export const draftConfirmed = (d: SentDoc | null) => !!d && d.status === 'Approved' && !d.stale

/** null: the list could not be read just now. */
export async function loadSent(bookingId: string): Promise<SentDoc[] | null> {
  const { data, error } = await supabase.rpc('kl_portal_docs_staff', { p_booking: bookingId })
  return error ? null : ((data as SentDoc[] | null) ?? [])
}
export async function sendToCustomer(tenantId: string, bookingId: string, slot: SentSlot, blId: string | null, blob: Blob, fileName: string): Promise<string | null> {
  const id = crypto.randomUUID(), path = sentPath(tenantId, bookingId, id)
  const up = await supabase.storage.from('ff-doc-files').upload(path, blob, { contentType: 'application/pdf', upsert: false })
  if (up.error) return `The file could not be saved: ${up.error.message}`
  const { error } = await supabase.rpc('kl_portal_doc_send', { p_id: id, p_booking: bookingId, p_slot: slot, p_bl: blId, p_file_name: fileName, p_path: path })
  return say(error)
}
export const hideSent = async (id: string) => say((await supabase.rpc('kl_portal_doc_hide', { p_id: id })).error)
export const mailTick = async (id: string, on: boolean) => say((await supabase.rpc('kl_bl_draft_mail_tick', { p_doc: id, p_confirmed: on })).error)

/** The arrival notice or DO as the Documents tab makes it, for a screen that does not have that tab open (the DO desk). */
export async function klDocPdf(booking: Booking, docType: 'can' | 'do', printedBy: string): Promise<Blob> {
  const [{ COMPANY_PUBLIC_COLS }, { buildOpDocSnapshot }, { klOpDocBlob }] = await Promise.all([import('./identity'), import('./pdf/opDocSnapshot'), import('./pdf/kinetic/klOpDocs')])
  const one = async (table: string, id?: string | null) => {
    if (!id) return null
    const { data, error } = await supabase.from(table).select('*').eq('id', id).maybeSingle()
    if (error) throw new Error('The booking could not be read just now. Try again.')
    return data as never
  }
  const [{ data: cs, error }, depot, returnDepot, surveyor, cha] = await Promise.all([
    supabase.from('company_settings').select(COMPANY_PUBLIC_COLS).limit(1).maybeSingle(),
    one('empty_depots', booking.depotId), one('empty_depots', booking.returnDepotId), one('surveyors', booking.surveyorRefId), one('chas', booking.chaId),
  ])
  const c = cs as unknown as Record<string, string | null> | null
  if (error || !c) throw new Error('The company details could not be read just now. Try again.')
  const logo = c.logo_path ? (await supabase.storage.from('company-assets').createSignedUrl(c.logo_path, 600)).data?.signedUrl : undefined
  return klOpDocBlob(buildOpDocSnapshot({
    docType, booking, printedBy, masters: { depot, returnDepot, surveyor, cha },
    company: { logoSrc: logo, legalName: c.legal_name ?? '', principalName: c.principal_name ?? '', corporateAddress: c.corporate_address ?? '', gstAddress: c.gst_address ?? '', tel: c.tel ?? '', email: c.email ?? '', website: c.website ?? '', gstin: c.gstin, pan: c.pan, cin: c.cin },
  }))
}
