import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { DataTable, type Column } from '../ui/DataTable'
import { Card } from './ui'
import { fmtDay } from './format'
import { pushRecent } from './recent'
import { releaseLabel } from '../../lib/blPending'
import { loadExportBlRelease, type ExportBlReleaseRow } from '../../lib/exportBlRelease'
import { useBackState } from '../../lib/backState'

/**
 * Export BL: awaiting customer release (Siddharth, 21 Dec, SQL 2432): the bookings behind the Home card of that name. Open sea exports
 * whose lifecycle step "Customer has released the BL" is not ticked, sailed ones first. Read only: no sell, rebate or profit figures.
 */
type Show = '' | 'sailed' | 'notyet'

export function OpsExportBlRelease({ onCount }: { onCount?: (n: number, rows: ExportBlReleaseRow[]) => void }) {
  const navigate = useNavigate()
  const [rows, setRows] = useState<ExportBlReleaseRow[] | null>(null)
  const [err, setErr] = useState('')
  const [show, setShow] = useBackState<Show>('t2-exprelease.show', '')

  const load = useCallback(async () => {
    const r = await loadExportBlRelease()
    setErr(r.error ? `Could not load the list: ${r.error}` : '')
    setRows(r.rows)
    if (!r.error) onCount?.(r.rows.length, r.rows)
  }, [onCount])
  useEffect(() => { void load() }, [load])

  const list = useMemo(() => (rows ?? []).filter((r) => !show || (show === 'sailed' ? !!r.sailed_on : !r.sailed_on)), [rows, show])
  const sailedN = (rows ?? []).filter((r) => !!r.sailed_on).length

  const columns: Column<ExportBlReleaseRow>[] = [
    { key: 'booking', header: 'Booking', mono: true, sortValue: (r) => r.ref, render: (r) => r.ref },
    { key: 'customer', header: 'Customer', sortValue: (r) => r.customer, render: (r) => r.customer || '—' },
    { key: 'bl', header: 'BL no.', mono: true, sortValue: (r) => r.hbl_no ?? r.mbl_no ?? '',
      render: (r) => (r.hbl_no || r.mbl_no
        ? <span className="flex flex-col leading-tight">{r.hbl_no && <span>HBL {r.hbl_no}</span>}{r.mbl_no && <span className="ops-cap">MBL {r.mbl_no}</span>}</span>
        : '—') },
    { key: 'status', header: 'Status', sortValue: (r) => r.status,
      render: (r) => (
        <span className="flex flex-col leading-tight" data-testid="export-release-status">
          <span>{r.status}</span>
          {releaseLabel(r.bl_choice) && <span className="ops-cap">{releaseLabel(r.bl_choice)} BL</span>}
        </span>
      ) },
    { key: 'etd', header: 'ETD (POL)', sortValue: (r) => r.etd ?? '', render: (r) => (r.etd ? fmtDay(r.etd) : '—') },
    { key: 'sailed', header: 'Sailed', sortValue: (r) => r.sailed_on ?? '', render: (r) => (r.sailed_on ? fmtDay(r.sailed_on) : '—') },
    { key: 'days', header: 'Days since sailing', align: 'n', sortValue: (r) => r.days_since_sailing ?? -1, render: (r) => r.days_since_sailing ?? '—' },
  ]

  return (
    <div className="ops space-y-3">
      <p className="ops-cap" data-testid="export-release-rule">
        Open sea exports where the customer has not released the BL yet. A booking leaves this list once
        "Customer has released the BL" is ticked on its lifecycle.
      </p>
      {err && <p className="ops-err">{err}</p>}
      <Card>
        <DataTable<ExportBlReleaseRow>
          screen="rks-export-bl-release"
          loading={!rows}
          rows={list}
          rowKey={(r) => r.ff_id}
          onRowClick={(r) => { pushRecent({ id: r.ff_id, ref: r.ref, customer: r.customer }); navigate(`/freight/${r.ff_id}`) }}
          rowHref={(r) => `/freight/${r.ff_id}`} rowLabel={(r) => `Open ${r.ref}`}
          columns={columns}
          empty={{ title: rows?.length ? 'Nothing with this filter' : 'Nothing waiting', hint: rows?.length ? undefined : 'Every open export has the customer release.' }}
          toolbar={
            <div role="tablist" aria-label="Which bookings" className="inline-flex rounded-btn border border-line p-0.5">
              {([['', 'All', rows?.length], ['sailed', 'Sailed', sailedN], ['notyet', 'Not sailed yet', rows ? rows.length - sailedN : undefined]] as const).map(([k, label, n]) => (
                <button key={k} type="button" role="tab" aria-selected={show === k} onClick={() => setShow(k)}
                  className={`ops-btn ops-btn-sm border-0 ${show === k ? 'ops-btn-primary' : ''}`}>{label}{n !== undefined ? ` (${n})` : ''}</button>
              ))}
            </div>
          }
        />
      </Card>
    </div>
  )
}
