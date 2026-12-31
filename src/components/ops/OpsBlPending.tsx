import { etaAsc } from '../../lib/etaOrder'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAccess } from '../../lib/access'
import { DataTable, type Column } from '../ui/DataTable'
import { DateInput } from '../ui/DateInput'
import { Modal } from '../ui/Modal'
import { Card } from './ui'
import { fmtDay, todayIso } from './format'
import { pushRecent } from './recent'
import { RELEASE_TYPES, fileLabel, fileNeeded, loadBlPending, markBl, markLabel, releaseLine, type BlChoice, type BlPendingRow } from '../../lib/blPending'
import { useBackState } from '../../lib/backState'

/**
 * RKS change 11 (19 Dec, SQL 1590): the BL pending list under Bookings. Siddharth: "whoever hasnt surrender/released their bl or
 * submitted, will be shown to us as a list". Columns as approved: booking, customer, BL no, type (OBL/Telex/Seaway), status, ETA POD,
 * days pending. Red: an export from 3 days before its POD ETA, an import once it has arrived. Staff mark it Surrendered, Released or
 * OBL received with the surrender copy or OBL scan; the date goes on the lifecycle and the row drops.
 * 19 Dec (Ameya): the Type column is gone; the release type is set in the booking's Documents tab and shows under the status as
 * "<release type> BL not handed in".
 */

const ACCEPT = '.pdf,.jpg,.jpeg,.png,.docx,.xlsx,application/pdf,image/jpeg,image/png'
type Dir = '' | 'Export' | 'Import'

// 20 Dec (Bookings count cards): the rows go up too, so the Bookings panel's BL pending card stays in step after a row is marked
export function OpsBlPending({ onCount }: { onCount?: (n: number, rows: BlPendingRow[]) => void }) {
  const navigate = useNavigate()
  const access = useAccess()
  const canMark = access.can('rb.lifecycle.use')
  const [rows, setRows] = useState<BlPendingRow[] | null>(null)
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const [dir, setDir] = useBackState<Dir>('t2-blpending.dir', '')
  const [redOnly, setRedOnly] = useBackState('t2-blpending.redOnly', false)
  const [marking, setMarking] = useState<BlPendingRow | null>(null)

  const load = useCallback(async () => {
    const r = await loadBlPending()
    setErr(r.error ? `Could not load the BL pending list: ${r.error}` : '')
    setRows(r.rows)
    if (!r.error) onCount?.(r.rows.length, r.rows)
  }, [onCount])
  useEffect(() => { void load() }, [load])
  useEffect(() => { if (!note) return; const t = window.setTimeout(() => setNote(''), 5000); return () => window.clearTimeout(t) }, [note])

  const list = useMemo(() => (rows ?? []).filter((r) => (!dir || r.booking_type === dir) && (!redOnly || r.red)).sort((a, b) => etaAsc(a.eta_pod, b.eta_pod)), [rows, dir, redOnly])
  const redN = (rows ?? []).filter((r) => r.red).length

  const columns: Column<BlPendingRow>[] = [
    { key: 'booking', header: 'Booking', mono: true, sortValue: (r) => r.ref,
      render: (r) => <span className="inline-flex items-center gap-1.5">{r.red && <span className="ops-dot-miss inline-block h-2 w-2 rounded-full" aria-label="Red" />}{r.ref}<span className="ops-cap">{r.booking_type}</span></span> },
    { key: 'customer', header: 'Customer', sortValue: (r) => r.customer, render: (r) => r.customer || '—' },
    { key: 'bl', header: 'BL no.', mono: true, sortValue: (r) => r.hbl_no ?? r.mbl_no ?? '',
      render: (r) => (r.hbl_no || r.mbl_no
        ? <span className="flex flex-col leading-tight">{r.hbl_no && <span>HBL {r.hbl_no}</span>}{r.mbl_no && <span className="ops-cap">MBL {r.mbl_no}</span>}</span>
        : '—') },
    { key: 'status', header: 'Status', sortValue: (r) => r.status,
      render: (r) => <span className="flex flex-col leading-tight"><span className={r.red ? 'ops-danger font-semibold' : ''}>{r.status}</span>{releaseLine(r.bl_choice) && <span className="ops-cap" data-testid="bl-release-line">{releaseLine(r.bl_choice)}</span>}{r.red_reason && <span className="ops-cap ops-danger">{r.red_reason}</span>}</span> },
    { key: 'eta', header: 'ETA POD', sortValue: (r) => r.eta_pod, render: (r) => <span className={r.red ? 'ops-danger font-semibold' : ''}>{r.eta_pod ? fmtDay(r.eta_pod) : '—'}</span> },
    { key: 'days', header: 'Days pending', align: 'n', sortValue: (r) => r.days_pending, render: (r) => r.days_pending },
    ...(canMark ? [{ key: 'mark', header: '', cellOpens: true,
      render: (r: BlPendingRow) => <button type="button" data-cell-open className="ops-btn ops-btn-sm" onClick={(e) => { e.stopPropagation(); setMarking(r) }}>Mark {markLabel(r.booking_type, r.bl_choice).toLowerCase()}</button> }] : []),
  ]

  return (
    <div className="ops space-y-3">
      <p className="ops-cap" data-testid="bl-pending-rule">
        Exports whose HBL or MBL is issued but not surrendered, telexed or seaway released, and imports whose OBL is not handed in or MBL not released.
        Red: an export from 3 days before its POD ETA, an import once it has arrived.
      </p>
      {err && <p className="ops-err">{err}</p>}
      {note && <p className="ops-note" role="status">{note}</p>}
      <Card>
        <DataTable<BlPendingRow>
          screen="t2-bl-pending"
          loading={!rows}
          rows={list}
          rowKey={(r) => r.ff_id}
          onRowClick={(r) => { pushRecent({ id: r.ff_id, ref: r.ref, customer: r.customer }); navigate(`/freight/${r.ff_id}`) }}
          rowHref={(r) => `/freight/${r.ff_id}`} rowLabel={(r) => `Open ${r.ref}`}
          columns={columns}
          empty={{ title: rows?.length ? 'Nothing pending with these filters' : 'No BL pending', hint: rows?.length ? undefined : 'Every issued BL is surrendered, released or handed in.' }}
          toolbar={<>
            <div role="tablist" aria-label="Export or import" className="inline-flex rounded-btn border border-line p-0.5">
              {([['', 'All'], ['Export', 'Export'], ['Import', 'Import']] as const).map(([k, label]) => (
                <button key={k} type="button" role="tab" aria-selected={dir === k} onClick={() => setDir(k)}
                  className={`ops-btn ops-btn-sm border-0 ${dir === k ? 'ops-btn-primary' : ''}`}>{label}{rows ? ` (${k ? rows.filter((r) => r.booking_type === k).length : rows.length})` : ''}</button>
              ))}
            </div>
            <label className="ops-cap flex items-center gap-2"><input type="checkbox" checked={redOnly} onChange={(e) => setRedOnly(e.target.checked)} /> Red only{rows ? ` (${redN})` : ''}</label>
          </>}
        />
      </Card>
      {marking && (
        <MarkDialog row={marking} onClose={() => setMarking(null)}
          onDone={(what) => { const r = marking; setMarking(null); setNote(`${r.ref} marked ${what}. The date is on its lifecycle.`); void load() }} />
      )}
    </div>
  )
}

function MarkDialog({ row, onClose, onDone }: { row: BlPendingRow; onClose: () => void; onDone: (what: string) => void }) {
  const [choice, setChoice] = useState<BlChoice>(row.bl_choice ?? 'Original')
  const [date, setDate] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const input = useRef<HTMLInputElement | null>(null)
  const what = markLabel(row.booking_type, choice)
  const needFile = fileNeeded(choice)
  const today = todayIso()
  const save = async () => {
    if (!date) { setErr('Type the date it was done.'); return }
    if (date > today) { setErr('The date cannot be in the future.'); return }
    if (needFile && !files.length) { setErr(`Upload the ${fileLabel(row.booking_type, choice).toLowerCase()} first.`); return }
    setBusy(true); setErr('')
    const e = await markBl(row, choice, date, files)
    setBusy(false)
    if (e) { setErr(e); return }
    onDone(what.toLowerCase())
  }
  return (
    <Modal open onClose={onClose} title={`Mark ${what.toLowerCase()}: ${row.ref}`} subtitle={`${row.customer}${row.hbl_no ? ` · HBL ${row.hbl_no}` : row.mbl_no ? ` · MBL ${row.mbl_no}` : ''}`}
      footer={<div className="flex justify-end gap-2">
        <button type="button" className="ops-btn" onClick={onClose}>Cancel</button>
        <button type="button" className="ops-btn ops-btn-primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving' : `Mark ${what.toLowerCase()}`}</button>
      </div>}>
      <div className="space-y-3 text-sm">
        <div>
          <p className="ops-cap mb-1">Release type</p>
          <div role="radiogroup" aria-label="Release type" className="inline-flex rounded-btn border border-line p-0.5">
            {RELEASE_TYPES.map((c) => (
              <button key={c.value} type="button" role="radio" aria-checked={choice === c.value} onClick={() => setChoice(c.value)}
                className={`ops-btn ops-btn-sm border-0 ${choice === c.value ? 'ops-btn-primary' : ''}`}>{c.label}</button>
            ))}
          </div>
        </div>
        <label className="block"><span className="ops-cap">Date {what.toLowerCase()}</span>
          <span className="mt-1 flex items-center gap-2">
            <DateInput aria-label="Date done" value={date} onChange={setDate} max={today} />
            <button type="button" className="ops-link text-[12px]" onClick={() => setDate(today)}>Today</button>
          </span>
        </label>
        <div>
          <p className="ops-cap mb-1">{fileLabel(row.booking_type, choice)}</p>
          <input ref={input} type="file" multiple className="hidden" accept={ACCEPT} onChange={(e) => { setFiles(Array.from(e.target.files ?? [])); e.target.value = '' }} />
          <span className="flex flex-wrap items-center gap-2">
            <button type="button" className="ops-btn ops-btn-sm" onClick={() => input.current?.click()}>{files.length ? 'Change file' : 'Upload file'}</button>
            <span className="ops-cap">{files.length ? files.map((f) => f.name).join(', ') : needFile ? 'Needed' : 'None'}</span>
          </span>
          <p className="ops-cap mt-1">Saved on the booking's lifecycle, on the step {row.booking_type === 'Export' ? '"BL released"' : '"Release BL received"'}.</p>
        </div>
        {err && <p className="ops-err" role="alert">{err}</p>}
        <p className="ops-cap">The row leaves the list once saved. Untick the step on the lifecycle to bring it back.</p>
      </div>
    </Modal>
  )
}
