import { isStandInNo, shownNo } from './containerText'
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
  const have = new Set(rows.map((r) => (shownNo(r.container_no) ?? '').replace(/\s+/g, '').toUpperCase()).filter(Boolean))
  const blanks = rows.filter((r) => !shownNo(r.container_no))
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

/**
 * 12 Dec (second pass): containers are made from the Number of containers, one blank row each, and the number is typed later.
 * Until SQL 0902 lets the database keep a blank number, a blank row is saved with a stand-in number that the screens show as blank:
 * TBAZ9 + 5 random digits + the ISO 6346 check digit (owner code TBA, category Z, so it reads as "to be advised" and is never a real box).
 * It passes every container check on the server (format, check digit, not twice on a booking or on two open bookings).
 * 0902 turns every stand-in into a real blank (NULL); from then on the screens save NULL straight away.
 */
export { isStandInNo, shownNo } from './containerText'

const ISO_VALUES = [10, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 34, 35, 36, 37, 38]
export function isoCheckDigit(first10: string): number {
  let total = 0
  for (let i = 0; i < 10; i++) {
    const ch = first10[i]
    const v = /[A-Z]/.test(ch) ? ISO_VALUES[ch.charCodeAt(0) - 65] : Number(ch)
    total += v * 2 ** i
  }
  return (total % 11) % 10
}
export function makeStandInNo(): string {
  const digits = String(Math.floor(Math.random() * 100000)).padStart(5, '0')
  const head = `TBAZ9${digits}`
  return head + String(isoCheckDigit(head))
}

/** Rows read straight from ff_containers, with stand-in numbers shown as blank. */
export function blankStandIns<T extends { container_no?: string | null }>(rows: T[]): T[] {
  return rows.map((r) => (isStandInNo(r.container_no) ? { ...r, container_no: null } : r))
}

/**
 * Add blank containers (one per type given) to a booking: NULL numbers when the database allows it (0902), else stand-in numbers.
 * Returns an error message, or null when they were added.
 */
export async function insertBlankContainers(ffId: string, types: (string | null)[]): Promise<string | null> {
  if (!types.length) return null
  const first = await supabase.from('ff_containers').insert(types.map((t) => ({ ff_shipment_id: ffId, container_no: null, size_type: t })))
  if (!first.error) return null
  if (!isMissingNullableContainerNo(first.error.message)) return first.error.message
  let last = ''
  for (let attempt = 0; attempt < 4; attempt++) {
    const { error } = await supabase.from('ff_containers').insert(types.map((t) => ({ ff_shipment_id: ffId, container_no: makeStandInNo(), size_type: t })))
    if (!error) return null
    last = error.message
    if (!/already on/i.test(error.message)) break // only a clash with another stand-in is worth another try
  }
  return last
}

export const NOT_SAVED = 'Not saved: you do not have access to change containers. Ask an Admin to tick it for you.'
/** Change one container. The database answers "no rows" without an error to a person who may not write, so an empty answer is a refusal too. */
export async function saveContainer(id: string, patch: Record<string, unknown>): Promise<string | null> {
  const { data, error } = await supabase.from('ff_containers').update(patch).eq('id', id).select('id')
  return error ? error.message : data?.length ? null : NOT_SAVED
}

/** Clear a typed number back to blank: NULL when the database allows it, else a fresh stand-in. */
export async function clearContainerNo(id: string): Promise<string | null> {
  const r = await saveContainer(id, { container_no: null })
  return isMissingNullableContainerNo(r) ? saveContainer(id, { container_no: makeStandInNo() }) : r
}
