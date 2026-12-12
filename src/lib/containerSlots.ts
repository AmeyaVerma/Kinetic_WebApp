import { supabase } from './supabaseClient'

/**
 * A booking's containers are booked first (count × type, numbers blank) and numbered later (12 Dec).
 * When numbers arrive from somewhere else (a mailed BL, a file import), they go into the blank slots first, so the booked count is not
 * exceeded: a slot of the same type when the number carries one, else the oldest blank slot. Only what does not fit is added as a new row,
 * and the database still refuses rows beyond the booked number of containers.
 */
export interface IncomingContainer { no: string; type?: string | null; extra?: Record<string, unknown> }

export const isMissingNullableContainerNo = (msg: string | undefined | null): boolean =>
  !!msg && /container_no/i.test(msg) && /not-null|null value/i.test(msg)

/** Plain message when the database still demands a container number (SQL 0902 not applied yet). */
export const NEEDS_0902 = 'Containers without a number cannot be saved yet: the database update for blank container numbers (SQL 0902) is not applied. Ask Ameya to apply it. Until then, add each container with its number.'

export async function fillContainerSlots(ffId: string, items: IncomingContainer[]): Promise<{ filled: number; added: number; skipped: number; error: string | null }> {
  const { data, error: readErr } = await supabase.from('ff_containers').select('id, container_no, size_type').eq('ff_shipment_id', ffId).order('created_at')
  if (readErr) return { filled: 0, added: 0, skipped: 0, error: readErr.message }
  const rows = (data as { id: string; container_no: string | null; size_type: string | null }[] | null) ?? []
  const have = new Set(rows.map((r) => (r.container_no ?? '').replace(/\s+/g, '').toUpperCase()).filter(Boolean))
  const blanks = rows.filter((r) => !(r.container_no ?? '').trim())
  let filled = 0; let added = 0; let skipped = 0
  const toInsert: Record<string, unknown>[] = []
  for (const it of items) {
    const no = it.no.replace(/\s+/g, '').toUpperCase()
    if (!no || have.has(no)) { skipped++; continue }
    have.add(no)
    const t = (it.type ?? '').trim()
    const i = t ? blanks.findIndex((b) => (b.size_type ?? '').trim() === t) : -1
    const slot = blanks.splice(i >= 0 ? i : 0, blanks.length ? 1 : 0)[0]
    if (slot) {
      const { error } = await supabase.from('ff_containers').update({ container_no: no, ...(it.extra ?? {}) }).eq('id', slot.id)
      if (error) return { filled, added, skipped, error: error.message }
      filled++
    } else {
      toInsert.push({ ff_shipment_id: ffId, container_no: no, ...(t ? { size_type: t } : {}), ...(it.extra ?? {}) })
    }
  }
  if (toInsert.length) {
    const { error } = await supabase.from('ff_containers').insert(toInsert)
    if (error) return { filled, added, skipped, error: error.message }
    added = toInsert.length
  }
  return { filled, added, skipped, error: null }
}
