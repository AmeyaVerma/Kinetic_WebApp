import { useBackState } from '../../lib/backState'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Select } from '../ui/Field'
import { AuditExport } from './AuditExport'
import { CsvButton } from '../ui/CsvButton'
import { supabase } from '../../lib/supabaseClient'
import { Loading } from '../ui/Loading'
import { DateBox } from '../ui/DateInput'
import { historyWho } from '../../lib/historyWho'
import { dateTimeAt } from '../../lib/klClock'

/**
 * The real audit trail, read from `audit_log` in Supabase.
 *
 * It previously showed an in-memory list seeded with a single placeholder
 * row, so nothing that actually happened — including every BL signature —
 * was visible. The table itself has been filling up the whole time; only the
 * screen was disconnected.
 *
 * Readable rather than raw: the table holds ~29k rows, almost all of them
 * row-level INSERTs from import batches. A page that dumps those newest-first
 * buries the handful of entries anyone opens this screen to find, so signing
 * and document events get their own filter and are named in plain words.
 */

type Row = {
  id: string
  table_name: string
  record_id: string | null
  action: string
  actor_id: string | null
  actor_role: string | null
  actor_tenant_id: string | null
  changed_at: string
  device: string | null
  /** The record's id in the old values: null when a function of ours wrote the line itself. */
  old_id?: string | null
  new_data: Record<string, unknown> | null
}

type Filter = 'signing' | 'documents' | 'changes' | 'all'

const FILTERS: { key: Filter; label: string; hint: string }[] = [
  { key: 'signing', label: 'Signing', hint: 'PINs, signatures and surrender stamps' },
  { key: 'documents', label: 'Documents', hint: 'BLs and generated documents' },
  { key: 'changes', label: 'Record changes', hint: 'Edits to bookings and masters' },
  { key: 'all', label: 'Everything', hint: 'Including bulk imports' },
]

/** Actions the signing function writes. */
const SIGNING_ACTIONS = [
  'BL_SIGNED',
  'SIGNING_PIN_SET',
  'SIGNING_PIN_FAILED',
  'SIGNING_LOCKED_OUT',
]

const DOCUMENT_TABLES = ['document_versions', 'bl_state', 'bl_versions', 'booking_documents']

export function AuditTrailTab() {
  const [rows, setRows] = useState<Row[]>([])
  const [people, setPeople] = useState<Record<string, { name: string; email: string }>>({})
  const [companies, setCompanies] = useState<Record<string, string>>({})
  const [filter, setFilter] = useBackState<Filter>('audit-trail-tab.filter', 'signing')
  const [limit, setLimit] = useState(100)
  // I6: filter by user, date and record type (read-only for everyone)
  const [who, setWho] = useBackState('audit-trail-tab.who', '')
  const [from, setFrom] = useBackState('audit-trail-tab.from', '')
  const [to, setTo] = useBackState('audit-trail-tab.to', '')
  const [recType, setRecType] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)

    let q = supabase
      .from('audit_log')
      .select('id, table_name, record_id, action, actor_id, actor_role, actor_tenant_id, changed_at, device, new_data, old_id:old_data->>id')
      .order('changed_at', { ascending: false })
      .limit(limit)

    if (filter === 'signing') q = q.in('action', SIGNING_ACTIONS)
    else if (filter === 'documents') q = q.in('table_name', DOCUMENT_TABLES)
    else if (filter === 'changes') {
      // Row-level edits, minus the document tables that have their own view.
      q = q.not('table_name', 'in', '(' + DOCUMENT_TABLES.join(',') + ')')
    }

    if (who) q = q.eq('actor_id', who)
    if (from) q = q.gte('changed_at', from)
    if (to) q = q.lt('changed_at', new Date(new Date(to).getTime() + 86_400_000).toISOString().slice(0, 10))
    if (recType) q = q.eq('table_name', recType)

    const [{ data, error: err }, { data: profiles }, { data: tenants }] = await Promise.all([
      q,
      supabase.rpc('access_people'), // F66: everyone who works in this company, whatever their home company is
      supabase.from('tenants').select('id, name'),
    ])
    setCompanies(Object.fromEntries(((tenants as { id: string; name: string }[]) ?? []).map((t) => [t.id, t.name])))

    if (err) setError(err.message)
    setRows((data as Row[]) ?? [])
    setPeople(
      Object.fromEntries(
        ((profiles as { user_id: string; name: string; email: string }[]) ?? []).map((p) => [
          p.user_id,
          { name: p.name, email: p.email },
        ]),
      ),
    )
    setLoading(false)
  }, [filter, limit, who, from, to, recType])

  useEffect(() => {
    load()
  }, [load])

  const companyOf = (r: Row) => (r.actor_tenant_id ? (companies[r.actor_tenant_id] ?? 'Unknown company') : '—')

  const actorOf = (r: Row) => historyWho({ ...r, old_data: r.old_id }, r.actor_id ? people[r.actor_id]?.name : undefined)

  /** Plain-English description of what the row records. */
  const describe = (r: Row): string => {
    const d = (r.new_data ?? {}) as Record<string, unknown>
    const bl = d.bl_number ? ' on ' + String(d.bl_number) : ''

    switch (r.action) {
      case 'BL_SIGNED':
        return (
          (d.option === 'surrender' ? 'Applied the surrender stamp' : 'Signed the BL') +
          bl +
          (d.how === 'by approval' ? ' by approving it' + (d.scan ? ', scan copy too' : '') : d.scan ? ' (Scan Copy)' : '') +
          (d.front_sheets ? ' across ' + String(d.front_sheets) + ' sheet(s)' : '')
        )
      case 'SIGNING_PIN_SET':
        return 'Set or changed their signing PIN'
      case 'SIGNING_PIN_FAILED':
        return (
          'Failed signing PIN attempt ' +
          (d.attempts ? '(' + String(d.attempts) + ')' : '') +
          (d.locked ? ' — locked out' : '')
        )
      case 'SIGNING_LOCKED_OUT':
        return 'Blocked while locked out after repeated failed PINs'
      case 'APPROVAL_SENT': case 'APPROVAL_APPROVED': case 'APPROVAL_REJECTED': case 'APPROVAL_COMMENT': case 'APPROVAL_TAKEN_BACK': case 'APPROVAL_CHANGED': case 'APPROVAL_PRE_APPROVED': case 'APPROVAL_PRE_UNDONE': {
        const did = { SENT: 'Sent for approval:', APPROVED: 'Approved', REJECTED: 'Rejected', COMMENT: 'Commented on', TAKEN_BACK: 'Took back', CHANGED: 'Changed after sending:', PRE_APPROVED: 'Approved ahead of the checkers:', PRE_UNDONE: 'Took back the early approval of' }[r.action.slice(9)]
        return `${did} ${String(d.document ?? 'invoice').toLowerCase()} ${String(d.number ?? '')}${d.as ? ` as ${String(d.as)}` : ''}${d.comment ? `: “${String(d.comment)}”` : ''}`
      }
      case 'INSERT':
        return 'Created ' + withA(humanTable(r.table_name))
      case 'UPDATE':
        return 'Updated ' + withA(humanTable(r.table_name))
      case 'DELETE':
        return 'Deleted ' + withA(humanTable(r.table_name))
      case 'BIN_RESTORED':
        return 'Restored a record from the Bin'
      case 'BIN_PURGED':
        return 'Removed a record from the Bin for good: ' + String(d.reason ?? '')
      case 'PERIOD_CLOSED':
        return 'Closed the period ' + String(d.start ?? '') + ' to ' + String(d.end ?? '')
      case 'PERIOD_REOPENED':
        return 'Reopened the period ' + String(d.start ?? '') + ' to ' + String(d.end ?? '') + ': ' + String(d.reason ?? '')
      case 'MONTHLY_EXPORT':
        return 'Ran the monthly export'
      default:
        return r.action + ' on ' + humanTable(r.table_name)
    }
  }

  const csvRows = useMemo(
    () =>
      rows.map((r) => ({
        At: dateTimeAt(r.changed_at, () => new Date(r.changed_at).toLocaleString()),
        Company: companyOf(r),
        Actor: actorOf(r),
        Role: r.actor_role ?? '',
        Device: r.device ?? '',
        Action: r.action,
        Detail: describe(r),
        Table: r.table_name,
        Record: r.record_id ?? '',
      })),
    // actorOf/describe are stable for a given rows+people pair.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, people, companies],
  )

  const active = FILTERS.find((f) => f.key === filter)

  return (
    <Card>
      <div className="space-y-3 px-5 py-5">
        <AuditExport />
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">
              Append-only — who did what, and when
            </p>
            <p className="text-xs text-muted">{active?.hint}</p>
          </div>

          <Select
            value={filter}
            onChange={(e) => setFilter(e.target.value as Filter)}
            className="ml-auto max-w-[12rem]"
          >
            {FILTERS.map((f) => (
              <option key={f.key} value={f.key}>
                {f.label}
              </option>
            ))}
          </Select>

          <CsvButton filename={'audit-trail-' + filter} rows={csvRows} />
        </div>

        <div className="flex flex-wrap items-end gap-3" data-testid="audit-filters">
          <label className="text-[11px] font-semibold text-muted">User
            <Select value={who} onChange={(e) => setWho(e.target.value)} className="mt-0.5 max-w-[12rem]">
              <option value="">Everyone</option>
              {Object.entries(people).sort((a, b) => a[1].name.localeCompare(b[1].name)).map(([id, p]) => <option key={id} value={id}>{p.name}</option>)}
            </Select>
          </label>
          <label className="text-[11px] font-semibold text-muted">From
            <DateBox value={from} onChange={(e) => setFrom(e.target.value)} className="mt-0.5 block rounded-input border border-line bg-surface px-2 py-1.5 text-xs text-heading" />
          </label>
          <label className="text-[11px] font-semibold text-muted">To
            <DateBox value={to} onChange={(e) => setTo(e.target.value)} className="mt-0.5 block rounded-input border border-line bg-surface px-2 py-1.5 text-xs text-heading" />
          </label>
          <label className="text-[11px] font-semibold text-muted">Record type
            <Select value={recType} onChange={(e) => setRecType(e.target.value)} className="mt-0.5 max-w-[12rem]">
              <option value="">All records</option>
              {[['ff_shipments', 'Booking'], ['invoices', 'Invoice'], ['quotations', 'Quote'], ['parties', 'Customer / party'], ['approvals', 'Approval'], ['rks_invoice_approvals', 'Invoice approval'], ['soa_months', 'SOA'], ['period_closes', 'Period close'], ...MONEY_RECORDS].map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </Select>
          </label>
          {(who || from || to || recType) && <Button size="sm" variant="ghost" onClick={() => { setWho(''); setFrom(''); setTo(''); setRecType('') }}>Clear filters</Button>}
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}

        {loading && <Loading />}

        {!loading && (
          <div className="flex items-start gap-3 border-b border-line pb-1.5 text-[11px] font-semibold text-muted" data-testid="audit-heading">
            <span className="w-36 shrink-0">When</span><span className="w-28 shrink-0">Company</span><span className="w-32 shrink-0">Who</span><span>What</span><span className="ml-auto max-w-[12rem] shrink-0">Device</span>
          </div>
        )}

        {!loading && rows.length === 0 && (
          <p className="py-4 text-sm text-muted">
            {filter === 'signing'
              ? 'Nothing signed yet. Signing a BL or applying the surrender stamp will appear here, with the name of whoever did it.'
              : 'No entries for this filter.'}
          </p>
        )}

        {!loading &&
          rows.map((r) => (
            <div
              key={r.id}
              className="flex items-start gap-3 border-b border-line py-2 text-xs last:border-0"
            >
              <span className="w-36 shrink-0 font-mono text-muted">
                {dateTimeAt(r.changed_at, () => new Date(r.changed_at).toLocaleString())}
              </span>
              <span className="w-28 shrink-0 text-muted">{companyOf(r)}</span>
              <span className="w-32 shrink-0 font-medium text-heading">
                {actorOf(r)}
                {r.actor_role ? (
                  <span className="block font-normal text-muted">{r.actor_role}</span>
                ) : null}
              </span>
              <span className="text-body">{describe(r)}</span>
              {r.device ? <span className="ml-auto max-w-[12rem] shrink-0 truncate text-[10px] text-muted" title={r.device}>{r.device}</span> : null}
            </div>
          ))}

        {!loading && rows.length >= limit && (
          <Button size="sm" variant="ghost" onClick={() => setLimit((n) => n + 200)}>
            Show older entries
          </Button>
        )}
      </div>
    </Card>
  )
}

/** SQL 3668, 3669: the money and container records that keep a history (RKS and Kinetic). */
const MONEY_RECORDS: [string, string][] = [['sales_purchase_docs', 'Line or vendor invoice'], ['vendor_bills', 'Vendor bill'], ['purchase_payments', 'Payment to a vendor'], ['invoice_receipts', 'Payment received'], ['bank_txn_links', 'Bank match'], ['soa_rebate_invoices', 'Rebate debit note'], ['agent_statement_payments', 'Payment on an agent statement'],
  ['kl_slot_rates', 'Slot rate'], ['kl_booking_slot_costs', 'Slot cost on a booking'], ['container_events', 'Container event'], ['booking_containers', 'Container on a booking'], ['kl_leases', 'Lease'], ['kl_empty_moves', 'Empty move'], ['mnr_estimates', 'Repair estimate'], ['dnd_billing', 'Detention bill']]

const withA = (w: string) => `${/^[aeio]/i.test(w) ? 'an' : 'a'} ${w}`

function humanTable(table: string): string {
  const names: Record<string, string> = {
    bookings: 'booking',
    ff_shipments: 'booking',
    ff_containers: 'container',
    ff_doc_files: 'document file',
    ff_lifecycle_ticks: 'lifecycle tick',
    ff_step_dates: 'lifecycle date',
    access_grants: 'person\'s access right',
    invoice_receipts: 'payment',
    invoices: 'invoice',
    invoice_lines: 'invoice line',
    bl_state: 'BL',
    bl_versions: 'BL version',
    document_versions: 'generated document',
    booking_documents: 'booking document',
    parties: 'party',
    containers: 'container',
    vessels: 'vessel',
    surveyors: 'surveyor',
    chas: 'CHA',
    empty_depots: 'depot',
    company_settings: 'company setting',
    signing_pins: 'signing PIN',
    profiles: 'user profile',
    vendor_bills: 'vendor bill', vendor_bill_lines: 'vendor bill line', purchase_payments: 'payment to a vendor', bank_txn_links: 'bank match', paid_line_ok: 'payment said to be right',
    zoho_bank_matches: 'suggested bank match', zoho_bills: 'bill sent to Zoho', soa_rebate_invoices: 'rebate debit note', sales_purchase_docs: 'line or vendor invoice', sales_purchase_links: 'link between a sale and a purchase',
    agent_statement_payments: 'payment on an agent statement', rks_credit_note_yes: 'yes for a credit note', ff_line_paid: 'line paid mark',
    kl_slot_rates: 'slot rate', kl_booking_slot_costs: 'slot cost on a booking', kl_leases: 'lease', kl_lease_boxes: 'container on a lease', kl_empty_moves: 'empty move', kl_empty_move_boxes: 'container on an empty move',
    container_events: 'container event', booking_containers: 'container on a booking', container_hire_costs: 'container hire cost', dnd_billing: 'detention bill',
    mnr_jobs: 'repair job', mnr_estimates: 'repair estimate', mnr_estimate_lines: 'repair estimate line', mnr_estimate_line_costs: 'repair cost',
  }
  return names[table] ?? table.replace(/_/g, ' ')
}
