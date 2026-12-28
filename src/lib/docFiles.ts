import { supabase } from './supabaseClient'
import { isRksCompany } from './company'
import { featureOn } from './features'
import { docsMissingChanged } from './docsMissing'
import { draftSlotOf, nameSaysDraft } from './docFiling'
import { SLOTS, slotLabel, type SlotKey } from './ffDocs'
import { readsAs } from './paperLook'

/** SQL 3400 (F106, F107, F137): files put under another document, removed files and putting them back, and the same file on another booking. RKS; Kinetic freight too by file_rules (SQL 3676). */
export interface RemovedFile { id: string; slot: SlotKey; file_name: string; storage_path: string; uploaded_by_name: string | null; uploaded_at: string; removed_at: string; removed_by: string | null; reason: string | null; can_restore: boolean }

export async function moveFile(id: string, slot: SlotKey, reason: string): Promise<string | null> {
  if (slot === 'TDS_LETTER') { // 28 Dec (SQL 4014): moved under TDS only when it is a TDS letter
    const { checkStoredTds, tdsScanOn } = await import('./tdsLetter')
    if (tdsScanOn()) {
      const { data } = await supabase.from('ff_doc_files').select('ff_shipment_id').eq('id', id).maybeSingle()
      const a = await checkStoredTds(id, (data?.ff_shipment_id as string | undefined) ?? '').catch((e: Error) => ({ ok: false, why: e.message }))
      if (!a.ok) return a.why
    }
  }
  const { error } = await supabase.rpc('move_ff_doc_file', { p_id: id, p_slot: slot, p_reason: reason })
  if (!error) docsMissingChanged()
  return error?.message ?? null
}
export async function removedFiles(ffId: string): Promise<RemovedFile[]> {
  if (!featureOn('file_rules')) return []
  const { data } = await supabase.rpc('removed_ff_doc_files', { p_ff: ffId })
  return (data as RemovedFile[] | null) ?? []
}
export async function restoreFile(id: string): Promise<string | null> {
  const { error } = await supabase.rpc('restore_ff_doc_file', { p_id: id })
  if (!error) docsMissingChanged()
  return error?.message ?? null
}

/** SQL 3676, Kinetic: the files that nobody may move or remove (an issued House BL, CRO or DO, surrender proof, invoice papers), each with why. Empty at RKS. */
export async function neverMoved(ffId: string): Promise<Record<string, string>> {
  if (isRksCompany() || !featureOn('file_rules')) return {}
  const { data } = await supabase.rpc('ff_docs_never', { p_ff: ffId })
  return Object.fromEntries(((data as { id: string; why: string }[] | null) ?? []).map((r) => [r.id, r.why]))
}

export interface Chosen { file: File; slot: SlotKey }
export interface FilingNote { file: File; text: string; /** the draft row it belongs under */ draft?: SlotKey; /** the row it reads as */ as?: SlotKey }
/** The papers that open something (the arrival notice, the DO release) when they are in: read before they are filed. */
const READ_FIRST = new Set<SlotKey>(['DO', 'HBL', 'MBL'])
/** What a typed PDF says it is, when that is another paper than the row it goes to. A scan is not read here: that takes a minute, and it is read after the upload. */
async function otherPaper(file: File, slot: SlotKey): Promise<SlotKey | null> {
  if (!READ_FIRST.has(slot) || !/pdf$/i.test(file.type || file.name)) return null
  const { linesOfFile } = await import('./lineInvoiceRead'), lines = await linesOfFile(file, file.name, false)
  if (!lines) return null
  const { dropNumbers, sortType } = await import('./dropSort')
  const reads = readsAs(slot as Parameters<typeof readsAs>[0], sortType(file.name, lines, { blNo: dropNumbers(file.name, lines).find((n) => n.kind === 'bl')?.no ?? null }))
  return reads === 'PURCHASE' ? 'LINE_LOCAL_INV' : reads
}
/** What to ask before these files are stored: a draft going under the final BL, or a file another booking already has. Empty = nothing to ask. */
export async function filingNotes(ffId: string, chosen: Chosen[]): Promise<FilingNote[]> {
  if (!featureOn('file_rules')) return []
  const listed = new Set<string>(SLOTS.map((s) => s.key))
  return (await Promise.all(chosen.map(async ({ file, slot }) => {
    const out: FilingNote[] = []
    const draft = draftSlotOf(slot)
    if (draft && nameSaysDraft(file.name)) out.push({ file, draft, text: `The name says draft, but it is going under ${slotLabel(slot)}, the final one.` })
    const reads = out.length ? null : await otherPaper(file, slot).catch(() => null)
    if (reads) out.push({ file, ...(listed.has(reads) && READ_FIRST.has(reads) ? { as: reads } : {}), text: `This looks like ${slotLabel(reads)}, but it is going under ${slotLabel(slot)}.` })
    const { data } = await supabase.rpc('ff_same_file_elsewhere', { p_ff: ffId, p_name: file.name, p_size: file.size })
    const on = (data as { ref: string; slot: SlotKey }[] | null) ?? []
    if (on.length) out.push({ file, text: `Already on ${on.map((x) => `${x.ref} as ${slotLabel(x.slot)}`).join(', ')}. Check it belongs to this booking.` })
    return out
  }))).flat()
}
