import { etaAsc } from '../../lib/etaOrder'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Search } from 'lucide-react'
import { DataTable, type Column } from '../ui/DataTable'
import { DateInput } from '../ui/DateInput'
import { Modal } from '../ui/Modal'
import { Chip } from '../ui/Chip'
import { Card } from '../ops/ui'
import { TypeToggle } from '../ops/OpsFilterBar'
import { fmtDay, plural } from '../ops/format'
import { useIsAdminView } from '../ui/AdminOnlyTag'
import { useAccess } from '../../lib/access'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { blpDocType, blpToday, loadKlBlPending, markKlBlDone } from '../../pages/kinetic/klBlPending'
import { KL_BL_ACTION_LABEL, KL_BL_KIND_LABEL, klBlPendingCount, type KlBlAction, type KlBlpRow } from '../../pages/kinetic/klBlPendingRules'
import { useBackState } from '../../lib/backState'

/**
 * Bookings > BL pending (change 11, Siddharth 19 Dec 2026), Kinetic NVOCC side. One row per booking and BL still to chase:
 * export HBL or MBL issued and not yet surrendered, telexed or seaway released; import OBL not handed in, or the line's MBL not
 * released. Red rows (export: from 3 days before ETA POD; import OBL: once the vessel arrived) come first. "Mark done" saves the
 * date on the booking's Lifecycle with an optional surrender copy or OBL scan, and the row drops. No money anywhere on this list.
 */
export function useKlBlPending(on = true) {
  const company = useAuthStore((s) => s.activeCompanyId)
  const [rows, setRows] = useState<KlBlpRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const reload = useCallback(async () => {
    const r = await loadKlBlPending(company).catch((e: unknown) => ({ rows: [] as KlBlpRow[], error: e instanceof Error ? e.message : String(e) }))
    setRows(r.rows); setError(r.error)
  }, [company])
  useEffect(() => { if (on) void reload() }, [reload, on])
  const drop = (key: string) => setRows((l) => (l ? l.filter((r) => r.key !== key) : l))
  return { rows, error, reload, drop, count: rows ? klBlPendingCount(rows) : null }
}
export type KlBlPendingState = ReturnType<typeof useKlBlPending>

export function KlBlPending({ state }: { state: KlBlPendingState }) {
  const navigate = useNavigate()
  const { rows, error, drop } = state
  const [find, setFind] = useState('')
  const [type, setType] = useBackState<'' | 'Import' | 'Export'>('kl-blpending.type', '')
  const [redOnly, setRedOnly] = useState(false)
  const [marking, setMarking] = useState<KlBlpRow | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const list = useMemo(() => {
    const q = find.trim().toLowerCase()
    return (rows ?? []).filter((r) => (!type || r.direction === type) && (!redOnly || r.red)
      && (!q || [r.ref, r.customer, ...r.blNos].some((v) => v.toLowerCase().includes(q))))
      .sort((a, b) => etaAsc(a.etaPod, b.etaPod))
  }, [rows, find, type, redOnly])
  const n = state.count

  const hrefOf = (r: KlBlpRow) => `/nvocc/${encodeURIComponent(r.ref || r.bookingId)}`
  const columns: Column<KlBlpRow>[] = [
    { key: 'booking', header: 'Booking', sortValue: (r) => r.ref, render: (r) => (
      <span className={`mono block font-medium ${r.red ? 'text-danger' : ''}`}>
        {r.red && <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-danger align-middle" aria-hidden="true" />}{r.ref}
        <span className="ops-cap ml-1.5 font-sans font-normal">{r.direction}</span>
      </span>
    ) },
    { key: 'customer', header: 'Customer', sortValue: (r) => r.customer, render: (r) => <span className="block" title={r.customer}>{r.customer || '—'}</span> },
    { key: 'bl', header: 'BL no.', render: (r) => <>
      <span className="ops-cap block">{KL_BL_KIND_LABEL[r.kind]}</span>
      <span className="mono block">{r.blNos.join(', ') || 'Not given'}</span></> },
    { key: 'type', header: 'Type', sortValue: (r) => r.type, render: (r) => <span>{r.type === 'Not set' ? <span className="text-text-muted">Not set</span> : r.type}</span> },
    { key: 'status', header: 'Status', render: (r) => <>
      <Chip variant={r.red ? 'hold' : 'customs'}>{r.status}</Chip>
      {r.redWhy && <span className="ops-cap mt-0.5 block text-danger">{r.redWhy}</span>}</> },
    { key: 'eta', header: 'ETA POD', sortValue: (r) => r.etaPod, render: (r) => <span className={r.red ? 'font-semibold text-danger' : 'ops-cap'}>{r.etaPod ? fmtDay(r.etaPod, true) : 'Not set'}</span> },
    { key: 'days', header: 'Days pending', align: 'n', sortValue: (r) => r.daysPending, render: (r) => <span className={r.red ? 'font-semibold text-danger' : ''} title={r.since ? `Since ${fmtDay(r.since)}` : 'No issue or sailing date yet'}>{r.daysPending ?? '—'}</span> },
    { key: 'act', header: '', render: (r) => (
      <button type="button" className="ops-btn" onClick={(e) => { e.stopPropagation(); setDone(null); setMarking(r) }}>
        {r.actions.length === 1 ? KL_BL_ACTION_LABEL[r.actions[0]] : 'Mark done'}
      </button>
    ) },
  ]

  return (
    <div className="space-y-3">
      <p className="ops-cap" data-testid="kl-bl-pending-rule">
        Export: an issued HBL or MBL not yet surrendered, telexed or seaway released, for the customer to chase. Red from 3 days before ETA POD.
        Import: the consignee's OBL not handed in, or the line's MBL not released. Red once the vessel has arrived and the OBL is not in.
      </p>
      {error && <p className="ops-err">Could not read the BL list: {error}</p>}
      {done && <p className="ops-note" role="status">{done}</p>}
      <Card>
        <DataTable<KlBlpRow>
          screen="kl-bl-pending"
          loading={rows === null}
          rows={list}
          rowKey={(r) => r.key}
          onRowClick={(r) => navigate(hrefOf(r))}
          rowHref={hrefOf} rowLabel={(r) => `Open ${r.ref}`}
          columns={columns}
          pageSize={50}
          empty={{ title: rows?.length ? 'No BL in this view' : 'No BL pending', hint: rows?.length ? 'Clear the search or the filters to see more.' : 'Every issued BL is surrendered, telexed or released.' }}
          toolbar={<>
            <label className="relative min-w-[200px]">
              <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted" />
              <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Booking, customer or BL" aria-label="Search BL pending" className="ops-input w-full pl-7" />
            </label>
            <TypeToggle value={type} onChange={setType} />
            <label className="ops-cap flex cursor-pointer items-center gap-1.5">
              <input type="checkbox" checked={redOnly} onChange={(e) => setRedOnly(e.target.checked)} /> Red only{n ? ` (${n.red})` : ''}
            </label>
          </>}
        />
      </Card>
      {marking && (
        <MarkDialog row={marking} onClose={() => setMarking(null)}
          onDone={(text) => { drop(marking.key); setMarking(null); setDone(text) }} />
      )}
    </div>
  )
}

function MarkDialog({ row, onClose, onDone }: { row: KlBlpRow; onClose: () => void; onDone: (text: string) => void }) {
  const me = useCurrentUser()
  const admin = useIsAdminView()
  const access = useAccess()
  const today = blpToday()
  const [action, setAction] = useState<KlBlAction>(row.actions[0])
  const [day, setDay] = useState(today)
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const fileLabel = action === 'obl_received' ? 'OBL scan' : action === 'line_released' ? 'Line release copy' : 'Surrender copy'

  const save = async () => {
    if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) { setErr('Pick the date it happened.'); return }
    if (day > today) { setErr('A date in the future cannot be saved.'); return }
    setBusy(true); setErr(null)
    const r = await markKlBlDone({ row, action, day, by: me?.name ?? null, file, doDesk: admin || access.can('kl.do_desk.use') })
    setBusy(false)
    if (r.error) { setErr(r.error); return }
    const [y, m, d] = day.split('-')
    onDone(`${row.ref}: ${KL_BL_KIND_LABEL[row.kind]} marked "${KL_BL_ACTION_LABEL[action]}" on ${d}/${m}/${y}${file ? `, ${blpDocType(action).toLowerCase()} attached` : ''}. The date is on the booking's Lifecycle.${r.warning ? ` ${r.warning}` : ''}`)
  }

  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={`${KL_BL_KIND_LABEL[row.kind]} on ${row.ref}`}
      subtitle={[row.customer, row.blNos.join(', '), row.type !== 'Not set' ? row.type : ''].filter(Boolean).join(' · ')}
      footer={<div className="flex justify-end gap-2">
        <button type="button" className="ops-btn" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="button" className="ops-btn ops-btn-primary" disabled={busy || !day} onClick={() => void save()}>{busy ? 'Saving…' : `Save as ${KL_BL_ACTION_LABEL[action].toLowerCase()}`}</button>
      </div>}>
      <div className="ops space-y-4">
        {row.actions.length > 1 && (
          <fieldset className="space-y-1.5">
            <legend className="mb-1 text-[12px] font-semibold">What happened</legend>
            {row.actions.map((a) => (
              <label key={a} className="flex cursor-pointer items-center gap-2 text-[13px]">
                <input type="radio" name="bl-action" checked={action === a} onChange={() => setAction(a)} /> {KL_BL_ACTION_LABEL[a]}
              </label>
            ))}
          </fieldset>
        )}
        <label className="block text-[12px] font-semibold">Date
          <DateInput aria-label="Date" className="mt-1" value={day} max={today} onChange={setDay} />
        </label>
        <label className="block text-[12px] font-semibold">{fileLabel} (optional)
          <input type="file" className="mt-1 block w-full text-[12px] font-normal" accept=".pdf,image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        <p className="ops-cap">The date goes on the booking's Lifecycle and the row leaves this list. A file is kept in the booking's Document centre.</p>
        {err && <p className="ops-err" role="alert">{err}</p>}
      </div>
    </Modal>
  )
}

/** "3 BL pending, 1 red" for headings and notes. */
export function blPendingText(n: { n: number; red: number } | null): string {
  if (!n) return ''
  return `${plural(n.n, 'BL')} pending${n.red ? `, ${n.red} red` : ''}`
}
