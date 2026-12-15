/** Pure helpers for files on portal requests (SQL 1203): kept apart from the Supabase client so tests can load them. */
export interface PortalFile { path: string; name: string; type: string; size: number | null }
type Row = Record<string, unknown>

export const REQUEST_FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword']
export const REQUEST_FILE_MAX = 10 * 1024 * 1024
export const REQUEST_FILES_PER_MESSAGE = 5

export function parseFiles(v: unknown): PortalFile[] {
  if (!Array.isArray(v)) return []
  return v.filter((f): f is Row => !!f && typeof f === 'object' && typeof (f as Row).path === 'string')
    .map((f) => ({ path: String(f.path), name: String(f.name ?? 'file'), type: String(f.type ?? ''), size: f.size == null ? null : Number(f.size) }))
}

/** Where a request file goes: <company>/requests/<thread>/<time>_<name> (staff notes: requests-internal). */
export function requestFilePath(tenantId: string, threadId: string, fileName: string, internal = false, now = Date.now()): string {
  const safe = fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80) || 'file'
  return `${tenantId}/${internal ? 'requests-internal' : 'requests'}/${threadId}/${now}_${safe}`
}

/** Plain reason a file cannot go, or null. */
export function requestFileProblem(f: { type: string; size: number; name: string }): string | null {
  if (!REQUEST_FILE_TYPES.includes(f.type)) return `${f.name}: attach a PDF, a photo, or a Word or Excel file.`
  if (f.size > REQUEST_FILE_MAX) return `${f.name} is over 10 MB.`
  return null
}

