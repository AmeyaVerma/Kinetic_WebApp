import { clashes, flat, labelOf, type Clash } from './bookingClash'
import { failureText, NETWORK_TEXT, NO_ROWS_TEXT } from './saveFeedbackCore'

/**
 * kr/019: a field changed on screen is saved in the background. Before, a refused save left the new value on screen as if it were saved, a save that
 * touched no row said nothing at all, and the last of two people won without a word. Now:
 *   - saves on one booking go one after the other;
 *   - the booking is read first: when somebody else changed the same field meanwhile, theirs stays and this person is told both values;
 *   - whatever is not saved goes back on screen, with the field and the reason.
 */
export interface SaveError { message?: string; code?: string }
export interface RowNow { version: number; seen: (column: string) => unknown }
export interface RowSave {
  /** one queue per row, e.g. "bookings:<id>" */ row: string
  patch: Record<string, unknown>
  /** what the person saw before the change, by column */ was: (column: string) => unknown
  /** false: the value is written whatever is there now (a change an Admin approved) */ check?: boolean
  read: () => PromiseLike<{ now: RowNow | null; error: SaveError | null }>
  /** writes only while the row still has this version; `version` null: no row was written */
  write: (version: number) => PromiseLike<{ version: number | null; error: SaveError | null }>
}
/** `clash`: the text already names the field */
export type RowSaved = { ok: true } | { ok: false; text: string; clash?: true }

const queue = new Map<string, Promise<unknown>>()
/** The version our own last save left behind: while the row still has it, nobody else touched it. */
const ours = new Map<string, number>()
/** A save in the queue was refused, so what the next one "saw" was never stored: it is not somebody else's change. */
const broke = new Set<string>()

export const reasonOf = (e: SaveError): string => (/failed to fetch|networkerror|load failed/i.test(e.message ?? '') ? NETWORK_TEXT : failureText(400, e))
export const fieldsOf = (patch: Record<string, unknown>): string => {
  const all = Object.keys(patch).filter((k) => patch[k] !== undefined && k !== 'edit_reason').map(labelOf)
  return all.length > 3 ? `${all.slice(0, 3).join(', ')} and ${all.length - 3} more` : all.join(', ')
}
const told = (c: Clash) => (/^[[{]/.test(c.now + c.mine) ? `${c.label} was changed by somebody else meanwhile` : `${c.label} was changed by somebody else meanwhile: it is now ${c.now}, you typed ${c.mine}`)

async function saveNow(s: RowSave): Promise<RowSaved> {
  const keys = Object.keys(s.patch).filter((k) => s.patch[k] !== undefined)
  // a second go only when another save on the same booking landed between the read and the write
  for (let go = 0; go < 3; go++) {
    const { now, error } = await s.read()
    if (error) return { ok: false, text: reasonOf(error) }
    if (!now) return { ok: false, text: NO_ROWS_TEXT }
    if (s.check !== false && !broke.has(s.row) && ours.get(s.row) !== now.version) {
      const row = Object.fromEntries(keys.map((k) => [k, now.seen(k)]))
      const other = clashes(keys, s.was, row, s.patch)
      if (other.length) return { ok: false, text: `${other.map(told).join('; ')}. Change it again if yours is right.`, clash: true }
    }
    const done = await s.write(now.version)
    if (done.error) return { ok: false, text: reasonOf(done.error) }
    if (done.version != null) { ours.set(s.row, done.version); return { ok: true } }
  }
  return { ok: false, text: NO_ROWS_TEXT }
}

/** `readAgain`: this was the last save waiting on the row and one of them was refused, so the row is read again now. */
export function saveRow(s: RowSave): Promise<RowSaved & { readAgain: boolean }> {
  const before = queue.get(s.row) ?? Promise.resolve()
  const mine = before.then(() => saveNow(s)).catch((e): RowSaved => ({ ok: false, text: reasonOf(e as SaveError) }))
  queue.set(s.row, mine)
  return mine.then((r) => {
    if (!r.ok) broke.add(s.row)
    if (queue.get(s.row) !== mine) return { ...r, readAgain: false }
    queue.delete(s.row)
    return { ...r, readAgain: broke.delete(s.row) }
  })
}
/** The fields of a refused save that still show the refused value: a newer change typed over it is left alone. */
export const stillShown = (patch: Record<string, unknown>, shown: (column: string) => unknown): string[] =>
  Object.keys(patch).filter((k) => patch[k] !== undefined && flat(shown(k)) === flat(patch[k]))
