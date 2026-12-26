import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { hideMoneyDiffs } from '../../lib/moneyRedact'
import { fmtDate, fmtDateTime } from '../../lib/dates'
import { dateTimeAt } from '../../lib/klClock'

/**
 * I6: the History tab on a booking, invoice, quote or customer. Reads the append-only audit trail for one record through
 * record_history (Admin only, on the server). Nobody can edit or delete these rows. Shows who, when, and each field that moved.
 */
interface Row { id: string; action: string; actor_name: string | null; actor_role: string | null; changed_at: string; old_data: Record<string, unknown> | null; new_data: Record<string, unknown> | null }

const NOISE = new Set(['updated_at', 'created_at', 'id', 'tenant_id', 'version', 'saved_at', 'editing_at', 'editing_by', 'editing_name', 'zoho_last_read_at', 'event'])
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ISO_DT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/
const ISO_D = /^\d{4}-\d{2}-\d{2}$/
// plain words: dates as 10-Dec-2026, a linked id as "linked record", true/false as Yes/No
const show = (v: unknown) => {
  if (v === null || v === undefined || v === '') return '—'
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  if (typeof v === 'object') return 'details'
  const t = String(v)
  if (UUID.test(t)) return 'a linked record'
  if (ISO_DT.test(t)) return fmtDateTime(t)
  if (ISO_D.test(t)) return fmtDate(t)
  return t
}
const label = (c: string) => c.replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase())

function changes(r: Row): [string, unknown, unknown][] {
  const o = r.old_data ?? {}; const n = r.new_data ?? {}
  if (r.action === 'INSERT' || (r.action !== 'UPDATE' && !r.old_data)) return []
  const all: [string, unknown, unknown][] = [...new Set([...Object.keys(o), ...Object.keys(n)])].filter((k) => !NOISE.has(k) && !/^lc_/.test(k) && !(k.endsWith('_id') && (UUID.test(String(o[k] ?? '')) || UUID.test(String(n[k] ?? '')))) && JSON.stringify(o[k]) !== JSON.stringify(n[k])).map((k) => [k, o[k], n[k]])
  return hideMoneyDiffs(all, (d) => d[0], (line) => [line, null, null])
}

/** SQL 3668 adds the money records. */
export type HistoryTable = 'ff_shipments' | 'invoices' | 'quotations' | 'parties' | 'sales_purchase_docs' | 'vendor_bills' | 'invoice_receipts' | 'purchase_payments' | 'bank_txn_links' | 'soa_rebate_invoices'

export function RecordHistory({ table, recordId }: { table: HistoryTable; recordId: string }) {
  const user = useCurrentUser()
  const isAdmin = String(user?.role) === 'admin'
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!isAdmin || !recordId) return
    void Promise.resolve(supabase.rpc('record_history', { p_table: table, p_record: recordId })).then(({ data, error: e }) => {
      if (e) setError(e.message)
      setRows((data as Row[]) ?? [])
    }, () => setError('History could not be loaded.'))
  }, [table, recordId, isAdmin])

  if (!isAdmin) return null
  if (error) return <p className="py-6 text-sm text-red-600">{error}</p>
  if (rows === null) return <p className="py-6 text-sm text-muted">Loading history...</p>
  if (rows.length === 0) return <p className="py-6 text-sm text-muted">Nothing recorded for this record yet.</p>
  return (
    <div data-testid="record-history">
      <p className="mb-2 text-xs text-muted">Every create, edit, delete and approval, with who and when. This record cannot be edited or deleted by anyone.</p>
      <ul className="divide-y divide-line text-xs">
        {rows.map((r) => {
          const ch = changes(r)
          return (
            <li key={r.id} className="py-2">
              <p className="text-heading"><span className="font-semibold">{r.actor_name ?? 'By system'}</span>{r.actor_role ? <span className="text-muted"> ({r.actor_role})</span> : null} · {r.action === 'INSERT' ? 'created it' : r.action === 'DELETE' ? 'deleted it' : r.action === 'UPDATE' ? 'changed it' : r.action} <span className="text-muted">· {dateTimeAt(r.changed_at, () => new Date(r.changed_at).toLocaleString())}</span></p>
              {/* 3411: a proforma's sending, approvals and comments; the words said with them */}
              {!['INSERT', 'UPDATE', 'DELETE'].includes(r.action) && typeof r.new_data?.comment === 'string' && <p className="ml-3 whitespace-pre-line text-body">“{r.new_data.comment}”</p>}
              {ch.slice(0, 12).map(([k, o, n]) => (
                <p key={k} className="ml-3 text-body"><span className="font-medium text-heading">{label(k)}:</span> <span className="text-muted line-through">{show(o)}</span> → {show(n)}</p>
              ))}
              {ch.length > 12 && <p className="ml-3 text-muted">and {ch.length - 12} more</p>}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
