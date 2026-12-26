import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { DataTable, type Column } from '../ui/DataTable'
import { Card } from './ui'
import { fmtDay } from './format'
import { pushRecent } from './recent'
import { releaseLine } from '../../lib/blPending'
import { loadReleaseHold, type ReleaseHoldRow } from '../../lib/releaseHold'
import { useBackState } from '../../lib/backState'

/**
 * Release BL / on hold (Ameya, 19 Dec, SQL 2130): the bookings behind the Home card "Arrived, release BL pending". Arrived sea imports
 * whose release BL has not come, with the ones the agent is holding first. The hold is the lifecycle step "Shipment on hold by agent";
 * a row drops once "Release BL received" (or DO received) is ticked. Read only: no sell, rebate or profit figures.
 */

type Show = '' | 'hold' | 'release'

// 20 Dec (Bookings count cards): the rows go up too, so the Bookings panel's Release BL card stays in step
export function OpsReleaseHold({ onCount }: { onCount?: (n: number, rows: ReleaseHoldRow[]) => void }) {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [rows, setRows] = useState<ReleaseHoldRow[] | null>(null)
  const [err, setErr] = useState('')
  const [show, setShow] = useBackState<Show>('t2-release.show', () => { const f = params.get('f'); return f === 'hold' || f === 'release' ? f : '' })

  const load = useCallback(async () => {
    const r = await loadReleaseHold()
    setErr(r.error ? `Could not load the list: ${r.error}` : '')
    setRows(r.rows)
    if (!r.error) onCount?.(r.rows.length, r.rows)
  }, [onCount])
  useEffect(() => { void load() }, [load])

  const list = useMemo(() => (rows ?? []).filter((r) => !show || (show === 'hold' ? r.agent_hold : !r.agent_hold)), [rows, show])
  const holdN = (rows ?? []).filter((r) => r.agent_hold).length

  const columns: Column<ReleaseHoldRow>[] = [
    { key: 'booking', header: 'Booking', mono: true, sortValue: (r) => r.ref,
      render: (r) => <span className="inline-flex items-center gap-1.5">{r.agent_hold && <span className="ops-dot-miss inline-block h-2 w-2 rounded-full" aria-label="On hold" />}{r.ref}</span> },
    { key: 'customer', header: 'Customer', sortValue: (r) => r.customer, render: (r) => r.customer || '—' },
    { key: 'bl', header: 'BL no.', mono: true, sortValue: (r) => r.hbl_no ?? r.mbl_no ?? '',
      render: (r) => (r.hbl_no || r.mbl_no
        ? <span className="flex flex-col leading-tight">{r.hbl_no && <span>HBL {r.hbl_no}</span>}{r.mbl_no && <span className="ops-cap">MBL {r.mbl_no}</span>}</span>
        : '—') },
    { key: 'status', header: 'Status', sortValue: (r) => r.status,
      render: (r) => (
        <span className="flex flex-col leading-tight" data-testid="release-hold-status">
          <span className={r.agent_hold ? 'ops-danger font-semibold' : ''}>{r.status}</span>
          {r.agent_hold && r.hold_since && <span className="ops-cap">Since {fmtDay(r.hold_since)}{r.hold_by ? `, marked by ${r.hold_by}` : ''}</span>}
          {r.agent_hold && r.hold_note && <span className="ops-cap">{r.hold_note}</span>}
          {!r.agent_hold && releaseLine(r.bl_choice) && <span className="ops-cap">{releaseLine(r.bl_choice)}</span>}
        </span>
      ) },
    { key: 'arrived', header: 'Arrived', sortValue: (r) => r.arrived_on, render: (r) => fmtDay(r.arrived_on) },
    { key: 'days', header: 'Days since arrival', align: 'n', sortValue: (r) => r.days_since_arrival, render: (r) => r.days_since_arrival },
  ]

  return (
    <div className="ops space-y-3">
      <p className="ops-cap" data-testid="release-hold-rule">
        Sea imports that have arrived at POD and whose release BL has not come yet. To mark the agent's hold, tick
        "Shipment on hold by agent" on the booking's lifecycle, with the reason in the note. A booking leaves this list once
        "Release BL received", "DO received" or "DO release to CHA" is ticked.
      </p>
      {err && <p className="ops-err">{err}</p>}
      <Card>
        <DataTable<ReleaseHoldRow>
          screen="rks-release-hold"
          loading={!rows}
          rows={list}
          rowKey={(r) => r.ff_id}
          onRowClick={(r) => { pushRecent({ id: r.ff_id, ref: r.ref, customer: r.customer }); navigate(`/freight/${r.ff_id}`) }}
          rowHref={(r) => `/freight/${r.ff_id}`} rowLabel={(r) => `Open ${r.ref}`}
          columns={columns}
          empty={{ title: rows?.length ? 'Nothing with this filter' : 'Nothing waiting', hint: rows?.length ? undefined : 'Every arrived import has its release BL.' }}
          toolbar={
            <div role="tablist" aria-label="Which bookings" className="inline-flex rounded-btn border border-line p-0.5">
              {([['', 'All', rows?.length], ['hold', 'On hold by agent', holdN], ['release', 'Release BL to come', rows ? rows.length - holdN : undefined]] as const).map(([k, label, n]) => (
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
