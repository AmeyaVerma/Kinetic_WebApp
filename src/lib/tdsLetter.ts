import { supabase } from './supabaseClient'
import { useAuthStore } from '../store/useAuthStore'
import { companyKindFrom } from './company'
import type { Line } from './blParse'

/**
 * SQL 4014 (Siddharth, 28 Dec: "we want the tds letter only"), RKS and Kinetic: a file offered as the TDS declaration is read in this browser (its text, or OCR of a scan or
 * photo) and the database says whether it is one. Anything else is refused with the reason before it goes up, and the database keeps nothing there that did not pass.
 */
export interface TdsAnswer { ok: boolean; /** what it looks like: declaration, certificate, advice, invoice, bl, challan, statement, no-tds, not-theirs, other, unreadable, admin, off */ kind: string; why: string | null }
export interface TdsPlace { ff?: string | null; booking?: string | null; invoice?: string | null }
export const TDS_PAPERS = ['TDS declaration', 'TDS certificate', 'TDS letter']

export const tdsScanOn = (): boolean => { const s = useAuthStore.getState(); return companyKindFrom(s.companies.find((c) => c.id === s.activeCompanyId)) !== 'fedrex' }

const words = (l: Line[]) => l.map((x) => x.text).join('\n')
const letters = (t: string) => t.replace(/[^A-Za-z]/g, '').length
const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name)

async function ask(path: string, file: File, text: string, how: 'text' | 'ocr', at: TdsPlace, reason: string | null): Promise<TdsAnswer> {
  const { data, error } = await supabase.rpc('tds_letter_check', { p_path: path, p_text: text, p_how: how, p_name: file.name, p_ff: at.ff ?? null, p_booking: at.booking ?? null, p_invoice: at.invoice ?? null, p_admin_reason: reason })
  // before 4014 is on the database there is no check, and the upload goes on as it did
  if (error) { if (/could not find the function|does not exist/i.test(error.message) && /tds_letter_check/.test(error.message)) return { ok: true, kind: 'off', why: null }; throw new Error(error.message) }
  return data as TdsAnswer
}

/** Reads the file and asks whether it is a TDS letter. `path` is where it will stand; the yes is only for that place. `reason`: an Admin lets it through. */
export async function checkTdsLetter(file: File, path: string, at: TdsPlace, opts: { say?: (m: string) => void; reason?: string } = {}): Promise<TdsAnswer> {
  const { say, reason = null } = opts
  say?.('Checking that this is a TDS letter…')
  let text = '', how: 'text' | 'ocr' = 'text'
  try {
    const { pdfLines, pdfPages, ocrLines } = await import('./blReader')
    if (isPdf(file)) {
      const buf = await file.arrayBuffer()
      text = words(await pdfLines(buf).catch(() => []))
      if (letters(text) >= 40) { const a = await ask(path, file, text, 'text', at, null); if (a.ok) return a }
      // no text, or its text alone does not do (a letterhead or the letter itself is a picture): the pages are read by OCR as well
      how = 'ocr'; text = `${text}\n${words(await ocrLines(await pdfPages(buf, 2), say).catch(() => []))}`
    } else { how = 'ocr'; text = words(await ocrLines([file], say).catch(() => [])) }
  } catch { /* the file does not open: the answer below says it could not be read */ }
  return ask(path, file, text, how, at, reason)
}

/** For a file that already stands on the booking (moved from another document). */
export async function checkStoredTds(id: string, ff: string): Promise<TdsAnswer> {
  const { data: row } = await supabase.from('ff_doc_files').select('storage_path, file_name, content_type').eq('id', id).maybeSingle()
  const { data } = row ? await supabase.storage.from('ff-doc-files').download(row.storage_path as string) : { data: null }
  if (!row || !data) return { ok: false, kind: 'unreadable', why: 'The file could not be opened to check it.' }
  return checkTdsLetter(new File([data], row.file_name as string, { type: (row.content_type as string | null) ?? data.type }), row.storage_path as string, { ff })
}
