import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { hideMoneyDiffs } from '../../lib/moneyRedact'
import { bySystem, historyWho } from '../../lib/historyWho'
import { fmtDate, fmtDateTime } from '../../lib/dates'
import { BOOKING_FIELD_LABEL } from '../../store/useDataStore'
import { DATE_ONLY_COLUMNS, HISTORY_LABEL } from '../kinetic/klBookingRules'

/**
 * The booking's real history, read from `audit_log`.
 *
 * It used to show an in-memory list that named the fields someone touched
 * and nothing else — no old value, no new value, and a row per keystroke
 * rather than per save. Postgres has been recording the whole picture the
 * entire time through the audit trigger: one append-only row per statement,
 * with the full before and after image and who was signed in. This reads
 * that instead, and names the person rather than their role.
 */

type Row = {
  id: string
  table_name: string
  action: string
  actor_id: string | null
  actor_role: string | null
  changed_at: string
  old_data: Record<string, unknown> | null
  new_data: Record<string, unknown> | null
  device?: string | null
}

/** Columns that move on their own and would drown the real changes. */
const NOISE = new Set(['updated_at', 'created_at', 'id', 'tenant_id', 'booking_id'])

/** camelCase labels, re-keyed to the snake_case columns Postgres reports. */
const COLUMN_LABEL: Record<string, string> = Object.fromEntries(
  Object.entries(BOOKING_FIELD_LABEL).map(([field, label]) => [
    field.replace(/([A-Z])/g, '_$1').toLowerCase(),
    label,
  ]),
)

function labelOf(column: string): string {
  // K-F26: plain labels ("Booking party", "ETD"), never the column name
  if (HISTORY_LABEL[column]) return HISTORY_LABEL[column]
  if (COLUMN_LABEL[column]) return COLUMN_LABEL[column]
  const words = column.replace(/_id$/, '').replace(/_/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** K6: id columns are shown as the name they point at (never a raw id like c2 or a5). Filled from the masters below. */
let NAMES: Record<string, string> = {}
const ID_COLUMNS = new Set(['booking_party_id', 'origin_agent_id', 'destination_agent_id', 'pod_agent_id', 'vessel_id', 'surveyor_id', 'surveyor_ref_id', 'empty_yard_id', 'depot_id', 'return_depot_id', 'cha_id', 'sales_owner_id'])

function show(v: unknown, column?: string): string {
  if (v === null || v === undefined || v === '') return '—'
  if (column && ID_COLUMNS.has(column)) return NAMES[String(v)] ?? 'a record no longer in the lists'
  if (typeof v === 'object') return Array.isArray(v) ? `${v.length} row(s)` : 'details'
  // bug 23: dates read as dd/mm/yyyy (with the time when there is one), never the raw 2026-12-01T00:00:00+00:00
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return fmtDate(v)
  // K-F26: a date field (ETD, ETA, cut-offs) shows the day only, even when stored with a time
  if (typeof v === 'string' && column && DATE_ONLY_COLUMNS.has(column) && /^\d{4}-\d{2}-\d{2}/.test(v)) return fmtDate(v.slice(0, 10))
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return /T00:00(:00(\.0+)?)?([+-]00(:?00)?|Z)?$/.test(v) ? fmtDate(v) : fmtDateTime(v)
  return String(v)
}

/** The fields that actually moved between the before and after images. */
function changesIn(row: Row): { column: string; from: unknown; to: unknown }[] {
  const after = row.new_data ?? {}
  const before = row.old_data ?? {}
  const all = Object.keys(after)
    .filter((k) => !NOISE.has(k))
    .filter((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null))
    .map((k) => ({ column: k, from: before[k], to: after[k] }))
  return hideMoneyDiffs(all, (d) => d.column, (line) => ({ column: line, from: null, to: null }))
}

/** K6: rapid toggles by one person (Transhipment Yes, No, Yes) become one line. Rows are newest first. */
type Merged = Row & { _changes: { column: string; from: unknown; to: unknown }[]; _count: number }
function collapse(rows: Row[]): Merged[] {
  const out: Merged[] = []
  for (const r of rows) {
    const ch = r.action === 'UPDATE' ? changesIn(r) : []
    const prev = out[out.length - 1]
    const key = ch.map((c) => c.column).sort().join(',')
    if (prev && ch.length > 0 && r.action === 'UPDATE' && prev.action === 'UPDATE' && prev.actor_id === r.actor_id && prev.table_name === r.table_name
      && prev._changes.map((c) => c.column).sort().join(',') === key && new Date(prev.changed_at).getTime() - new Date(r.changed_at).getTime() < 5 * 60_000) {
      prev._changes = prev._changes.map((c) => ({ column: c.column, to: c.to, from: ch.find((x) => x.column === c.column)?.from }))
      prev._count++
      prev.old_data = r.old_data
      continue
    }
    out.push({ ...r, _changes: ch, _count: 1 })
  }
  return out
}

const TABLE_NAME: Record<string, string> = {
  bookings: 'Booking',
  bl_state: 'BL',
  bl_versions: 'BL version',
  booking_charges: 'Charge line',
  booking_documents: 'Document',
  booking_milestones: 'Milestone',
  container_activities: 'Container activity',
  container_activity_marks: 'Container activity',
  cro_documents: 'CRO',
  document_versions: 'Generated document',
}

/** The newest meaningful history line ("Vessel changed", "Booking created") and when, for "Latest update" (K-F24). */
export async function loadLatestChange(dbId: string): Promise<{ text: string; at: string } | null> {
  const { data } = await supabase.from('audit_log').select('id, table_name, action, actor_id, actor_role, changed_at, old_data, new_data')
    .eq('record_id', dbId).order('changed_at', { ascending: false }).limit(30)
  for (const r of (data as Row[] | null) ?? []) {
    if (r.action === 'UPDATE') {
      const ch = changesIn(r)
      if (!ch.length) continue
      const names = [...new Set(ch.map((c) => labelOf(c.column)))]
      return { text: `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''} changed`, at: r.changed_at }
    }
    return { text: `${TABLE_NAME[r.table_name] ?? 'Record'} ${r.action === 'INSERT' ? 'created' : 'deleted'}`, at: r.changed_at }
  }
  return null
}

/** `pageSize`: show the newest N with "Show more" (K-F26: Kinetic shows 10 at a time). Without it, everything. */
export function BookingAuditLog({ dbId, pageSize }: { dbId: string | undefined; pageSize?: number }) {
  const [shown, setShown] = useState(pageSize ?? Infinity)
  const [rows, setRows] = useState<Row[]>([])
  const [people, setPeople] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!dbId) {
      setRows([])
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    Promise.all([
      supabase
        .from('audit_log')
        .select('id, table_name, action, actor_id, actor_role, changed_at, old_data, new_data, device')
        .eq('record_id', dbId)
        .order('changed_at', { ascending: false })
        .limit(200),
      supabase.from('profiles').select('id, name'),
      supabase.rpc('access_people'), // an Admin's own list: also colleagues whose home company is another one
      // bug 18: parties has no name column (display_name), so it is read as name: display_name
      Promise.all(['parties', 'agents', 'vessels', 'surveyors', 'empty_depots'].map((t) => supabase.from(t).select(t === 'parties' ? 'id, name:display_name' : 'id, name').limit(5000))),
    ]).then(([audit, own, team, masters]) => {
      if (cancelled) return
      const profiles = { data: [...((own.data as { id: string; name: string }[]) ?? []), ...((team.data as { user_id: string; name: string }[] | null) ?? []).map((p) => ({ id: p.user_id, name: p.name }))] }
      NAMES = {}
      for (const m of masters) for (const x of (m.data as { id: string; name: string }[]) ?? []) NAMES[String(x.id)] = x.name
      for (const x of profiles.data) NAMES[String(x.id)] = x.name
      setRows((audit.data as Row[]) ?? [])
      setPeople(
        Object.fromEntries(
          profiles.data.map((p) => [p.id, p.name]),
        ),
      )
      setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [dbId])

  if (!dbId) {
    return (
      <p className="py-4 text-center text-sm text-muted">
        This booking is not in the database, so it has no audit history.
      </p>
    )
  }
  if (loading) return <p className="py-4 text-center text-sm text-muted">Loading history…</p>
  if (rows.length === 0) return <p className="py-4 text-center text-sm text-muted">No activity yet</p>

  return (
    <div className="space-y-0">
      {/* bug 23: a save that changed no field tells the reader nothing, so it is left out */}
      {collapse(rows).filter((r) => r.action !== 'UPDATE' || r._changes.length > 0).slice(0, shown).map((r) => {
        const changes = r._changes
        const who = bySystem(r) ? historyWho(r, r.actor_id ? people[r.actor_id] : undefined) : (r.actor_id && people[r.actor_id]) || (r.actor_id ? 'A team member' : 'System (automatic)')
        return (
          <div key={r.id} className="flex items-start gap-3 border-b border-line py-2.5 text-xs last:border-0">
            <span className="w-36 shrink-0 font-mono text-muted">
              {fmtDateTime(r.changed_at)}
            </span>
            <span className="w-32 shrink-0 font-medium text-heading">
              {who}
              {r.actor_role && <span className="block font-normal text-muted">{r.actor_role}</span>}
            </span>
            <div className="min-w-0 text-body">
              {r.action !== 'UPDATE' ? (
                <span>
                  {TABLE_NAME[r.table_name] ?? r.table_name}{' '}
                  {r.action === 'INSERT' ? 'created' : 'deleted'}
                </span>
              ) : changes.length === 0 ? (
                <span className="text-muted">
                  {TABLE_NAME[r.table_name] ?? r.table_name} saved — no field changed
                </span>
              ) : (
                <ul className="space-y-0.5">
                  {changes.map((c) => (
                    <li key={c.column}>
                      <span className="font-medium text-heading">{labelOf(c.column)}</span>{' '}
                      {JSON.stringify(c.from ?? null) === JSON.stringify(c.to ?? null)
                        ? <span className="text-muted">changed {r._count} times, back to <span className="text-heading">{show(c.to, c.column)}</span></span>
                        : <><span className="text-muted line-through">{show(c.from, c.column)}</span>{' → '}<span className="text-heading">{show(c.to, c.column)}</span>{r._count > 1 && <span className="text-muted"> ({r._count} quick changes)</span>}</>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )
      })}
      {(() => {
        const total = collapse(rows).filter((r) => r.action !== 'UPDATE' || r._changes.length > 0).length
        return pageSize && total > shown ? (
          <button type="button" className="mt-2 text-xs font-semibold text-link hover:underline" onClick={() => setShown((n) => n + pageSize)}>
            Show more ({total - shown} older)
          </button>
        ) : null
      })()}
    </div>
  )
}
