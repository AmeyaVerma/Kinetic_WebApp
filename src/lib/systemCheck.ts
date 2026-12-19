import { supabase } from './supabaseClient'

/**
 * Change 8 (19 Dec): the "Approved by system" line (SQL 1580). A mail that carries a document which passed a system check ends with one
 * small line that names what it was checked against. A failed check gives no line and a reason for staff to see before they send.
 * Plain mails, and documents with no system check, get no line. RKS and Kinetic (1760: Kinetic tax invoices and the NVOCC DO letter
 * mail, table 'bookings'); Fedrex gets no line.
 */
export interface CheckLine { line: string | null; failed: string | null }

const NONE: CheckLine = { line: null, failed: null }

/** What the database says for this document: the line, or why there is none. Any error reads as no line. */
export async function systemCheckLine(table: 'invoices' | 'ff_doc_files' | 'bookings', id: string): Promise<CheckLine> {
  const { data, error } = await supabase.rpc('system_check_line', { p_table: table, p_id: id })
  if (error || !data) return NONE
  const d = data as { line?: string | null; failed?: string | null }
  return { line: d.line ?? null, failed: d.failed ?? null }
}

/** Keep the result of the SI against HBL draft compare, so the HBL draft mail to the customer knows whether it passed. */
export async function recordHblDraftCheck(draftId: string, siId: string, passed: boolean, mismatches: string[]): Promise<void> {
  await Promise.resolve(supabase.rpc('record_doc_check', {
    p_doc_file: draftId, p_kind: 'hbl_draft_vs_si', p_against: [siId], p_passed: passed, p_mismatches: mismatches,
  })).then(() => undefined, () => undefined)
}
