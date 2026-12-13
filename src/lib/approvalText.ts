import type { Approval } from './types'

/**
 * Bugs 29 and 47: an approval's summary can hold a raw record id ("Insert invoice items: f0676de0-…"), or a bare
 * "a record" once the id is hidden. Name the record from the request itself where it can (a master change carries the
 * new or old row), use plain verbs, and fall back to the booking reference or "a record" only when nothing names it.
 */
const UUID_IN_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi
const VERB: Record<string, string> = { Insert: 'Add', Update: 'Change', Delete: 'Remove' }

function nameFromPayload(a: Pick<Approval, 'payload'>): string | null {
  const p = a.payload as unknown as { new?: Record<string, unknown> | null; old?: Record<string, unknown> | null } | undefined
  const row = p?.new ?? p?.old
  if (!row || typeof row !== 'object') return null
  for (const k of ['name', 'legal_name', 'display_name', 'label', 'item_name', 'description', 'item_code', 'code']) {
    const v = row[k]
    if (typeof v === 'string' && v.trim() && !/^[0-9a-f-]{36}$/i.test(v.trim())) return v.trim()
  }
  return null
}

export function approvalSummary(a: Pick<Approval, 'summary' | 'payload' | 'entityType'>, ref?: string | null): string {
  let s = a.summary ?? ''
  if (a.entityType === 'master_change') {
    // "Insert invoice items: X" reads as "Add invoice items: X"
    s = s.replace(/^(Insert|Update|Delete)\b/, (m) => VERB[m] ?? m)
  }
  if (!UUID_IN_TEXT.test(s)) { UUID_IN_TEXT.lastIndex = 0; return s }
  UUID_IN_TEXT.lastIndex = 0
  // Retest 13 Dec: a request for a new master row that was saved with no name says so, instead of "a record"
  const p = a.payload as unknown as { op?: string; new?: unknown } | undefined
  const unnamed = a.entityType === 'master_change' && p?.op === 'INSERT' && p.new ? 'a new entry with no name filled in' : null
  const bareRef = ref && !/^[0-9a-f-]{36}$/i.test(ref) ? ref : null
  return s.replace(UUID_IN_TEXT, nameFromPayload(a) ?? bareRef ?? unnamed ?? 'a record')
}
