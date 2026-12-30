import { supabase } from './supabaseClient'
import { useAuthStore } from '../store/useAuthStore'
import { companyKindFrom } from './company'
import type { Line } from './blParse'
import type { PageInk } from './tdsPage'

/**
 * SQL 4014 (Siddharth, 28 Dec: "tds declaration is taken in a format ... signed and stamped and filled in"), RKS and Kinetic: a file offered as the TDS declaration is read in this
 * browser as it looks on the page, and the database says whether it is our format, filled in, for this customer and invoice, on a letterhead, signed and stamped (or Form 16A itself).
 * Anything else is refused with the reason before it goes up, and the database keeps nothing there that did not pass.
 */
export interface TdsAnswer { ok: boolean; /** declaration, certificate, or why not: not-format, not-filled, no-letterhead, not-signed, not-stamped, not-theirs, not-us, advice, invoice, bl, challan, statement, other, unreadable; admin, off */ kind: string; why: string | null }
export interface TdsPlace { ff?: string | null; booking?: string | null; invoice?: string | null }
export const TDS_PAPERS = ['TDS declaration', 'TDS certificate', 'TDS letter']

export const tdsScanOn = (): boolean => { const s = useAuthStore.getState(); return companyKindFrom(s.companies.find((c) => c.id === s.activeCompanyId)) !== 'fedrex' }

const words = (l: Line[]) => l.map((x) => x.text).join('\n')
const letters = (t: string) => t.replace(/[^A-Za-z]/g, '').length
const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name)

async function ask(path: string, file: File, text: string, how: 'text' | 'ocr', at: TdsPlace, reason: string | null, page: PageInk | null): Promise<TdsAnswer> {
  const { data, error } = await supabase.rpc('tds_letter_check', { p_path: path, p_text: text, p_how: how, p_name: file.name, p_ff: at.ff ?? null, p_booking: at.booking ?? null, p_invoice: at.invoice ?? null, p_admin_reason: reason, p_page: page })
  // before 4014 is on the database there is no check, and the upload goes on as it did
  if (error) { if (/could not find the function|does not exist/i.test(error.message) && /tds_letter_check/.test(error.message)) return { ok: true, kind: 'off', why: null }; throw new Error(error.message) }
  return data as TdsAnswer
}

/** What stands in the file, and how the page looks. `us`: the line "To, <us>" when it is not RKS or Kinetic. */
export async function readTdsFile(file: File, say?: (m: string) => void, us?: RegExp): Promise<{ text: string; how: 'text' | 'ocr'; page: PageInk | null }> {
  say?.('Checking the TDS declaration…')
  let text = '', how: 'text' | 'ocr' = 'ocr', page: PageInk | null = null
  try {
    const { pdfLines, pdfPages } = await import('./blReader')
    const { readTdsPage } = await import('./tdsPage')
    if (isPdf(file)) {
      const buf = await file.arrayBuffer()
      text = words(await pdfLines(buf).catch(() => []))
      // Form 16A comes from the tax site as text and has no stamp; everything else is judged by how the page looks
      if (letters(text) >= 40 && /FORM\s*(NO\.?)?\s*(16\s*A|131)|CERTIFICATE\s+UNDER\s+SECTION/i.test(text) && !/WE HAVE DEDUCTED TDS/i.test(text)) how = 'text'
      else { const r = await readTdsPage(await pdfPages(buf, 2), say, us); if (letters(r.text) >= 40) text = r.text; page = r.page }
    } else { const r = await readTdsPage([file], say, us); text = r.text; page = r.page }
  } catch { /* the file does not open: the answer says it could not be read */ }
  return { text, how, page }
}

/** Reads the file and asks whether it is the TDS declaration. `path` is where it will stand; the yes is only for that place. `reason`: an Admin lets it through. */
export async function checkTdsLetter(file: File, path: string, at: TdsPlace, opts: { say?: (m: string) => void; reason?: string } = {}): Promise<TdsAnswer> {
  const { text, how, page } = await readTdsFile(file, opts.say)
  return ask(path, file, text, how, at, opts.reason ?? null, page)
}

/** For a file that already stands on the booking (moved from another document). */
export async function checkStoredTds(id: string, ff: string): Promise<TdsAnswer> {
  const { data: row } = await supabase.from('ff_doc_files').select('storage_path, file_name, content_type').eq('id', id).maybeSingle()
  const { data } = row ? await supabase.storage.from('ff-doc-files').download(row.storage_path as string) : { data: null }
  if (!row || !data) return { ok: false, kind: 'unreadable', why: 'The file could not be opened to check it.' }
  return checkTdsLetter(new File([data], row.file_name as string, { type: (row.content_type as string | null) ?? data.type }), row.storage_path as string, { ff })
}
