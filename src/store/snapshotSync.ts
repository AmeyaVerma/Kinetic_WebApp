import { supabase } from '../lib/supabaseClient'

/**
 * Keeps whole records of the MNR and HR slices in the database (REQ-157, 161).
 *
 * These screens were written against an in-browser list that every action
 * edits. Rather than rewrite forty actions, the slice is watched like the
 * approvals queue: a record that is new or changed is upserted, and the slice
 * is filled from the database when the screen opens. Records already loaded
 * from the database are marked as known so they are not written straight back.
 *
 * A write that the database refuses (for example Finance trying to change a
 * job) is reported in the console and the record is retried on its next change,
 * not silently treated as saved.
 */

export interface SliceSpec<T> {
  table: string
  /** The records of this slice in the current state. */
  items: (state: never) => T[]
  /** A stable id for a record. */
  id: (t: T) => string
  /** The row to write for a record. */
  toRow: (t: T) => Record<string, unknown>
  /** The record from a stored row. */
  fromRow: (row: Record<string, unknown>) => T
  /** True when the record has not changed since it was last known (default: same object). */
  same?: (a: T, b: T) => boolean
}

const known = new Map<string, Map<string, unknown>>()
const timers = new Map<string, number>()
const queued = new Map<string, Map<string, Record<string, unknown>>>()

function bucket(table: string) {
  let m = known.get(table)
  if (!m) known.set(table, (m = new Map()))
  return m
}

/** Records came out of the database: remember them so they are not written back. */
export function markKnown<T>(spec: SliceSpec<T>, items: T[]) {
  const m = bucket(spec.table)
  for (const t of items) m.set(spec.id(t), t)
}

export function forgetAll() {
  known.clear()
}

/** Called on every state change; writes what is new or changed, after a short pause. */
export function syncSlice<T>(spec: SliceSpec<T>, items: T[]) {
  const m = bucket(spec.table)
  const same = spec.same ?? ((a: T, b: T) => a === b)
  let q = queued.get(spec.table)
  for (const t of items) {
    const id = spec.id(t)
    const prev = m.get(id) as T | undefined
    if (prev !== undefined && same(prev, t)) continue
    m.set(id, t)
    if (!q) queued.set(spec.table, (q = new Map()))
    q.set(id, spec.toRow(t))
  }
  if (!q || q.size === 0 || timers.has(spec.table)) return
  timers.set(
    spec.table,
    window.setTimeout(() => {
      timers.delete(spec.table)
      const batch = queued.get(spec.table)
      queued.delete(spec.table)
      if (!batch || batch.size === 0) return
      void Promise.resolve(supabase.from(spec.table).upsert([...batch.values()], { onConflict: spec.table === 'employee_pay' ? 'employee_id' : 'id' })).then(({ error }) => {
        if (error) {
          console.error(`${spec.table}: could not save`, error.message)
          // Not saved: forget them so the next change tries again.
          for (const id of batch.keys()) bucket(spec.table).delete(id)
        }
      })
    }, 400),
  )
}

/** Reads the stored records of a slice; null when the read was refused or failed. */
export async function loadSlice<T>(spec: SliceSpec<T>): Promise<T[] | null> {
  const { data, error } = await supabase.from(spec.table).select('*')
  if (error || !data) return null
  const items = (data as Record<string, unknown>[]).map(spec.fromRow)
  markKnown(spec, items)
  return items
}
