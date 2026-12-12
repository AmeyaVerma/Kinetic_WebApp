import { supabase } from '../../lib/supabaseClient'
import type { BookSheet } from '../../lib/xlsxBook'

/** #36 Admin workbook library: the three tables of SQL 0795 (Admin only, per company). */
export interface Workbook { id: string; name: string; folder: string | null; tags: string[]; file_name: string | null; version: number; updated_at: string; created_at: string }
export interface WbSheet { id: string; workbook_id: string; position: number; name: string; columns: string[]; updated_at: string }
export interface WbRow { id: string; pos: number; level: number; cells: string[] }
export interface SearchHit { workbook_id: string; workbook: string; folder: string | null; sheet_id: string; sheet: string; row_id: string; pos: number; cells: string[] }

const WB_COLS = 'id, name, folder, tags, file_name, version, updated_at, created_at'
const SHEET_COLS = 'id, workbook_id, position, name, columns, updated_at'

/** True when the error says the table or function is not there yet (SQL 0795/0796 not applied). */
export function isMissing(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false
  return ['42P01', 'PGRST205', 'PGRST202', '42883'].includes(err.code ?? '') || /does not exist|could not find the (table|function)/i.test(err.message ?? '')
}

export async function listWorkbooks() {
  return supabase.from('admin_workbooks').select(WB_COLS).order('folder', { nullsFirst: false }).order('name')
}
export async function listSheets(workbookId: string) {
  return supabase.from('admin_workbook_sheets').select(SHEET_COLS).eq('workbook_id', workbookId).order('position')
}
/** Every row of a sheet in order, read page by page (the database returns at most 1000 per read). */
export async function loadRows(sheetId: string): Promise<{ rows: WbRow[]; error: string | null }> {
  const out: WbRow[] = []
  const size = 1000
  for (let from = 0; ; from += size) {
    const { data, error } = await supabase.from('admin_workbook_rows').select('id, pos, level, cells').eq('sheet_id', sheetId).order('pos').order('id').range(from, from + size - 1)
    if (error) return { rows: out, error: error.message }
    out.push(...((data ?? []) as WbRow[]))
    if (!data || data.length < size) break
  }
  return { rows: out, error: null }
}

/** Adds sheets (with all their rows, in batches) to a workbook, starting at a sheet position. Returns the first error, if any. */
export async function insertSheets(workbookId: string, tenantId: string, sheets: BookSheet[], startPos: number, onProgress?: (done: number, total: number) => void): Promise<string | null> {
  const total = sheets.reduce((n, s) => n + s.rows.length, 0)
  let done = 0
  for (let i = 0; i < sheets.length; i++) {
    const s = sheets[i]
    const { data, error } = await supabase.from('admin_workbook_sheets').insert({ workbook_id: workbookId, tenant_id: tenantId, position: startPos + i, name: s.name, columns: s.columns }).select('id').single()
    if (error) return error.message
    const sheetId = (data as { id: string }).id
    for (let k = 0; k < s.rows.length; k += 500) {
      const batch = s.rows.slice(k, k + 500).map((r, j) => ({ sheet_id: sheetId, workbook_id: workbookId, tenant_id: tenantId, pos: k + j + 1, level: r.level, cells: r.cells }))
      const res = await supabase.from('admin_workbook_rows').insert(batch)
      if (res.error) return res.error.message
      done += batch.length
      onProgress?.(done, total)
    }
  }
  return null
}

export async function touchWorkbook(id: string, patch: Partial<Pick<Workbook, 'name' | 'folder' | 'tags' | 'file_name' | 'version'>> = {}) {
  return supabase.from('admin_workbooks').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id)
}

export async function searchAll(q: string) {
  return supabase.rpc('admin_workbook_search', { p_q: q, p_limit: 200 })
}

/** Reads a whole workbook back (every sheet and row) for download. */
export async function readWholeWorkbook(workbookId: string): Promise<{ sheets: BookSheet[]; error: string | null }> {
  const { data, error } = await listSheets(workbookId)
  if (error) return { sheets: [], error: error.message }
  const sheets: BookSheet[] = []
  for (const s of (data ?? []) as WbSheet[]) {
    const { rows, error: e } = await loadRows(s.id)
    if (e) return { sheets, error: e }
    sheets.push({ name: s.name, columns: s.columns, rows: rows.map((r) => ({ level: r.level, cells: r.cells })) })
  }
  return { sheets, error: null }
}
