import { supabase } from './supabaseClient'
import { isRksCompany } from './company'
import { docsMissingChanged } from './docsMissing'
import { draftSlotOf, nameSaysDraft } from './docFiling'
import { slotLabel, type SlotKey } from './ffDocs'

/** SQL 3400 (F106, F107, F137): files put under another document, removed files and putting them back, and the same file on another booking. RKS only. */
export interface RemovedFile { id: string; slot: SlotKey; file_name: string; storage_path: string; uploaded_by_name: string | null; uploaded_at: string; removed_at: string; removed_by: string | null; reason: string | null; can_restore: boolean }

export async function moveFile(id: string, slot: SlotKey, reason: string): Promise<string | null> {
  const { error } = await supabase.rpc('move_ff_doc_file', { p_id: id, p_slot: slot, p_reason: reason })
  if (!error) docsMissingChanged()
  return error?.message ?? null
}
export async function removedFiles(ffId: string): Promise<RemovedFile[]> {
  if (!isRksCompany()) return []
  const { data } = await supabase.rpc('removed_ff_doc_files', { p_ff: ffId })
  return (data as RemovedFile[] | null) ?? []
}
export async function restoreFile(id: string): Promise<string | null> {
  const { error } = await supabase.rpc('restore_ff_doc_file', { p_id: id })
  if (!error) docsMissingChanged()
  return error?.message ?? null
}

export interface Chosen { file: File; slot: SlotKey }
export interface FilingNote { file: File; text: string; draft?: SlotKey }
/** What to ask before these files are stored: a draft going under the final BL, or a file another booking already has. Empty = nothing to ask. */
export async function filingNotes(ffId: string, chosen: Chosen[]): Promise<FilingNote[]> {
  if (!isRksCompany()) return []
  return (await Promise.all(chosen.map(async ({ file, slot }) => {
    const out: FilingNote[] = []
    const draft = draftSlotOf(slot)
    if (draft && nameSaysDraft(file.name)) out.push({ file, draft, text: `The name says draft, but it is going under ${slotLabel(slot)}, the final one.` })
    const { data } = await supabase.rpc('ff_same_file_elsewhere', { p_ff: ffId, p_name: file.name, p_size: file.size })
    const on = (data as { ref: string; slot: SlotKey }[] | null) ?? []
    if (on.length) out.push({ file, text: `Already on ${on.map((x) => `${x.ref} as ${slotLabel(x.slot)}`).join(', ')}. Check it belongs to this booking.` })
    return out
  }))).flat()
}
