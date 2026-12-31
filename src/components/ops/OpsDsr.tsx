import { compareEta } from '../../lib/etaOrder'
import { todayIso } from './format'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useNavigate } from 'react-router-dom'
import { useAuthStore } from '../../store/useAuthStore'
import { useAccess } from '../../lib/access'
import { useCompanyBrand } from '../../lib/useCompanyBrand'
import { downloadXlsx, sheetBrand, type SheetSpec } from '../../lib/dsrDownload'
import { ColumnChooser } from '../list/ColumnChooser'
import { useSavedColumns } from '../list/useSavedColumns'
import { DataTable, type Column } from '../ui/DataTable'
import { Card, Chip } from './ui'
import { chipOf, isLive, loadBookings, type OpsBooking, vesselVoyage } from './data'
import { fmtDay, plural } from './format'
import { pushRecent } from './recent'
import { OpsCustomerSheet } from './OpsCustomerSheet'
import { useBookingPayStatus, payChipCls } from './payStatus'
import { useFfKind } from '../../lib/company'
import { useBackState } from '../../lib/backState'

/**
 * 35 DSR (T2), the customer's status report: pick a customer, see their open bookings. Columns: booking, their ref, containers, vessel,
 * from, ETA, status, remarks. Download Excel and Columns. Email to customer is shown but off: nothing is sent from here yet.
 * No money column exists in this report, for anyone (the rows come from loadBookings, which reads no money).
 * 1610 (RKS): a Payment column says Paid, Pending or Not invoiced (a word, never an amount); it can be hidden in Columns.
 */

/** Ameya 14 Dec (RKS): a closed booking (Close booking, or every step ticked) stays in the DSR and its status reads CLOSED. Cancelled stays out. */
const isClosed = (b: OpsBooking) => b.closed && !b.cancelled
/** Ameya 21 Dec: closed shipments never show in the Status report or the Customer sheet (nor their Excel). Closed = Close booking
 * (closed_at / lc_closed) or the database stage reading Closed; cancelled stays out as before. */
export const dsrOpen = (b: OpsBooking) => isLive(b) && !/^closed$/i.test(b.engine?.status ?? '')
/** Ameya 21 Dec: Import / Export filter on the DSR view. '' = both. The Customer sheet always shows one direction and follows this pick. */
export type DsrKind = '' | 'Import' | 'Export'
const KIND_STORE = 'rks-dsr-kind'
/** M6: the DSR status. The database stage's status word (Booked, Sailed, On board (the database says On the water), Arrived, Delivered, Closed, Cancelled, On hold) once 0800 is applied. */
const dsrStatus = (b: OpsBooking): string => (isClosed(b) ? 'CLOSED' : b.engine && !b.onHold ? b.engine.status : chipOf(b).label)

interface DsrCol { key: string; header: string; text: (b: OpsBooking) => string; render?: (b: OpsBooking) => ReactNode; mono?: boolean; sort?: (b: OpsBooking) => string | number | null }

const COLS: DsrCol[] = [
  { key: 'booking', header: 'Booking no.', text: (b) => b.ref, mono: true },
  { key: 'theirRef', header: 'Line / agent booking no.', text: (b) => b.theirRef || '', mono: true },
  { key: 'containers', header: 'Containers', text: (b) => (b.containerNos.length ? b.containerNos.join(', ') : String(b.containers || '')),
    render: (b) => <span title={b.containerNos.join(', ') || undefined}>{b.containerNos.length ? `${b.containers} · ${b.containerNos.slice(0, 2).join(', ')}${b.containerNos.length > 2 ? ` +${b.containerNos.length - 2}` : ''}` : b.containers || '—'}</span> },
  { key: 'sizeType', header: 'Size and type', text: (b) => b.sizeType },
  { key: 'vessel', header: 'Vessel', text: (b) => vesselVoyage(b.vessel, b.voyage) },
  // Siddharth 52: POL, POD and FPOD each have a column (POD is where the line discharges, FPOD the final port when it differs).
  { key: 'from', header: 'POL', text: (b) => b.pol },
  { key: 'pod', header: 'POD', text: (b) => b.pod },
  { key: 'fpod', header: 'FPOD', text: (b) => (b.fpod && b.fpod !== b.pod ? b.fpod : '') },
  { key: 'eta', header: 'POD ETA', text: (b) => (b.eta ? fmtDay(b.eta) : ''), sort: (b) => b.eta ?? null },
  // M6 40/53/152: the DSR status word comes from the database stage (0800) when it is applied, else the list chip's rule.
  { key: 'status', header: 'Status', text: (b) => dsrStatus(b), render: (b) => <Chip kind={isClosed(b) ? 'delivered' : chipOf(b).kind}>{dsrStatus(b)}</Chip> },
  { key: 'remarks', header: 'Remarks', text: (b) => b.remark },
  { key: 'payment', header: 'Payment', text: (b) => b.payStatus ?? '', render: (b) => (b.payStatus ? <span className={`rounded px-2 py-0.5 text-[11px] font-semibold ${payChipCls(b.payStatus)}`}>{b.payStatus}</span> : '—') },
]
const KEYS = COLS.map((c) => c.key)
const KEYS_NO_PAY = KEYS.filter((k) => k !== 'payment')

/**
 * Siddharth 55: the Remarks cell edits in place. Click, type, Enter or click away to save; Esc puts the old text back.
 * Writes only the remark column of that one booking (History records the change in the database). Closed or cancelled
 * bookings, and people without booking edit rights, see plain text.
 */
function DsrRemark({ b, canEdit, onSaved }: { b: OpsBooking; canEdit: boolean; onSaved: (id: string, remark: string) => void }) {
  const [val, setVal] = useState(b.remark)
  const [editing, setEditing] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  useEffect(() => { if (!editing) setVal(b.remark) }, [b.remark, editing])
  useEffect(() => { if (!note) return; const t = window.setTimeout(() => setNote(null), 2500); return () => window.clearTimeout(t) }, [note])
  if (!canEdit || b.closed || b.cancelled) return <span className="block max-w-[260px] truncate" title={b.remark || undefined}>{b.remark || '—'}</span>
  const save = async () => {
    setEditing(false)
    const next = val.trim()
    if (next === b.remark.trim()) return
    const { error } = await supabase.from('ff_shipments').update({ remark: next || null }).eq('id', b.id)
    if (error) { setNote({ ok: false, text: error.message }); setVal(b.remark); return }
    onSaved(b.id, next)
    setNote({ ok: true, text: 'Remark saved' })
  }
  return (
    <span className="relative block" onClick={(e) => e.stopPropagation()}>
      {editing
        ? <input autoFocus value={val} maxLength={300} aria-label={`Remark for ${b.ref}`} onChange={(e) => setVal(e.target.value)} onBlur={() => void save()}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setVal(b.remark); setEditing(false) } }}
            className="ops-input w-full min-w-[180px]" />
        : <button type="button" data-cell-open onClick={() => setEditing(true)} title="Click to edit the remark" className="block w-full max-w-[260px] truncate rounded-btn px-1 py-0.5 text-left hover:bg-surface-head">
            {b.remark || <span className="text-text-muted">Add remark</span>}</button>}
      {note && <span className={`absolute left-0 top-full z-10 mt-0.5 whitespace-nowrap rounded-btn px-2 py-0.5 text-[11px] shadow ${note.ok ? 'bg-ok-soft text-ok' : 'bg-ers text-er'}`}>{note.text}</span>}
    </span>
  )
}

export function OpsDsr() {
  const navigate = useNavigate()
  const access = useAccess()
  // Final decisions (14 Dec, Siddharth): closed bookings never show in the DSR. This replaces Ameya's 14 Dec "closed stays as CLOSED".
  const keepClosed = false
  const [rows, setRows] = useState<OpsBooking[] | undefined>(undefined)
  const [err, setErr] = useState('')
  const [customer, setCustomer] = useBackState('t2-dsr.customer', '')
  const [msg, setMsg] = useState('')
  const rksCo = useFfKind() === 'rks'
  const keys = rksCo ? KEYS : KEYS_NO_PAY
  const [visible, setVisible] = useSavedColumns('t2-dsr', keys, keys)
  // Siddharth 12 Dec: the DSR has two views, the status report and the Customer sheet (his customer format); the choice is kept for this tab
  const canSheet = access.can('dsr.sheets.view')
  const [pane, setPaneRaw] = useState<'report' | 'sheet'>(() => { try { return window.sessionStorage.getItem('rks-dsr-pane') === 'sheet' ? 'sheet' : 'report' } catch { return 'report' } })
  const setPane = (p: 'report' | 'sheet') => { setPaneRaw(p); try { window.sessionStorage.setItem('rks-dsr-pane', p) } catch { /* private mode */ } }
  const showSheet = pane === 'sheet' && canSheet
  const [kind, setKindRaw] = useState<DsrKind>(() => { try { const v = window.sessionStorage.getItem(KIND_STORE); return v === 'Import' || v === 'Export' ? v : '' } catch { return '' } })
  const setKind = (k: DsrKind) => { setKindRaw(k); try { window.sessionStorage.setItem(KIND_STORE, k) } catch { /* private mode */ } }

  useEffect(() => {
    let live = true
    loadBookings().then((b) => { if (live) setRows(b.filter((x) => dsrOpen(x) || (keepClosed && isClosed(x)))) }).catch((e: Error) => { if (live) setErr(e.message) })
    return () => { live = false }
  }, [keepClosed])
  // the Customer sheet never lists a closed booking (Ameya 14 Dec): it gets the open ones only
  const ids = useMemo(() => rows?.map((b) => b.id), [rows])
  const pay = useBookingPayStatus(ids, rksCo)
  const openRows = useMemo(() => rows?.filter(dsrOpen).map((b) => ({ ...b, payStatus: pay.get(b.id) })), [rows, pay])

  // the bookings of the picked direction (Import, Export, or both); the customer list and its counts follow it
  const ofKind = useMemo(() => (rows ?? []).filter((b) => !kind || b.type === kind), [rows, kind])
  // one name per customer, whatever the capitals (loadBookings already merged the spellings)
  const customers = useMemo(() => {
    const m = new Map<string, { name: string; n: number }>()
    for (const b of ofKind) if (b.customerKey) { const c = m.get(b.customerKey) ?? { name: b.customer, n: 0 }; c.n++; m.set(b.customerKey, c) }
    return [...m.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name))
  }, [ofKind])
  // a customer with no bookings of the new direction would leave an empty list: the pick goes back to All customers
  useEffect(() => { if (rows && customer && !customers.some(([k]) => k === customer)) setCustomer('') }, [rows, customer, customers])
  const list = useMemo(() => ofKind.filter((b) => !customer || b.customerKey === customer).map((b) => ({ ...b, payStatus: pay.get(b.id) }))
    // by POD ETA (Siddharth, 31 Dec), the newest-added booking first on the same day (the Excel download follows this order too)
    .sort((a, b) => compareEta(a.eta, b.eta) || b.created.localeCompare(a.created) || b.ref.localeCompare(a.ref, undefined, { numeric: true })), [ofKind, customer, pay])
  const shown = COLS.filter((c) => c.key === 'booking' || (visible.includes(c.key) && (rksCo || c.key !== 'payment')))
  const canEditRemark = access.can('rb.shipment.use')
  const remarkSaved = (id: string, remark: string) => setRows((rs) => rs?.map((r) => (r.id === id ? { ...r, remark } : r)))
  const columns: Column<OpsBooking>[] = shown.map((c) => ({ key: c.key, header: c.header, mono: c.mono,
    render: c.key === 'remarks' ? (b: OpsBooking) => <DsrRemark b={b} canEdit={canEditRemark} onSaved={remarkSaved} /> : c.render ?? ((b: OpsBooking) => c.text(b) || '—'),
    sortValue: c.key === 'remarks' ? undefined : (c.sort ?? c.text), cellOpens: c.key === 'remarks' }))
  const name = customers.find(([k]) => k === customer)?.[1].name ?? ''

  const companyName = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? '')
  const brandLogo = useCompanyBrand().logoUrl
  const download = async () => {
    setMsg('')
    const spec: SheetSpec = {
      title: 'DSR',
      ...sheetBrand(companyName, brandLogo),
      heading: [`Daily status report${kind ? ` (${kind.toLowerCase()})` : ''}${name ? `: ${name}` : ''}`, `Date: ${fmtDay(new Date().toISOString())}`],
      subtitle: [`${kind ? `${kind} · ` : ''}${keepClosed ? `${plural(list.length, 'booking')}${list.some(isClosed) ? `, ${list.filter(isClosed).length} closed` : ''}` : plural(list.length, 'open booking')}`],
      noGroups: true,
      cols: [{ label: 'Sr', group: '' }, ...shown.map((c) => ({ label: c.header, group: '' }))],
      rows: list.map((b, i) => [String(i + 1), ...shown.map((c) => c.text(b))]),
    }
    const m = await downloadXlsx(spec, `dsr-${(name || 'all').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}${kind ? `-${kind.toLowerCase()}` : ''}-${todayIso()}.xlsx`)
    if (m) setMsg(m)
  }

  return (
    <div className="ops space-y-3">
      {err && <p className="ops-err">{err}</p>}
      {canSheet && (
        <div role="tablist" aria-label="DSR view" className="inline-flex rounded-btn border border-line p-0.5">
          {([['report', 'Status report'], ['sheet', 'Customer sheet']] as const).map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={(k === 'sheet') === showSheet} onClick={() => setPane(k)}
              className={`ops-btn ops-btn-sm border-0 ${(k === 'sheet') === showSheet ? 'ops-btn-primary' : ''}`}>{label}</button>
          ))}
        </div>
      )}
      {showSheet ? <OpsCustomerSheet rows={openRows} kind={kind} onKind={setKind} /> : <>
      {msg && <p className="ops-note">{msg}</p>}
      {(customer || kind) && rows && (
        <p className="ops-note flex flex-wrap items-center gap-2" data-testid="dsr-filter-note">
          Showing {plural(list.length, 'booking')} of {rows.length}{kind ? `, ${kind.toLowerCase()} only` : ''}{customer ? ` for customer ${name}` : ''}.
          <button type="button" className="ops-btn ops-btn-sm" onClick={() => { setCustomer(''); setKind('') }}>Show all</button>
        </p>
      )}
      <Card>
        <DataTable<OpsBooking>
          screen="t2-dsr"
          loading={!rows}
          rows={list}
          rowKey={(b) => b.id}
          onRowClick={(b) => { pushRecent({ id: b.id, ref: b.ref, customer: b.customer }); navigate(`/freight/${b.id}`) }}
          rowHref={(b) => `/freight/${b.id}`} rowLabel={(b) => `Open ${b.ref}`}
          columns={columns}
          empty={{ title: keepClosed ? (customer ? 'This customer has no bookings' : 'No bookings') : (customer ? 'This customer has no open bookings' : kind ? `No open ${kind.toLowerCase()} bookings` : 'No open bookings') }}
          toolbar={<>
            <label className="ops-cap flex items-center gap-2">Customer
              <select className="ops-input min-w-[220px]" value={customer} onChange={(e) => setCustomer(e.target.value)}>
                <option value="">All customers</option>
                {customers.map(([k, c]) => <option key={k} value={k}>{c.name} ({c.n})</option>)}
              </select></label>
            <label className="ops-cap flex items-center gap-2">Type
              <select className="ops-input" value={kind} data-testid="dsr-kind" onChange={(e) => setKind(e.target.value === 'Import' || e.target.value === 'Export' ? e.target.value : '')}>
                <option value="">Import and export</option>
                <option value="Import">Import</option>
                <option value="Export">Export</option>
              </select></label>
            {!rksCo && <button type="button" className="ops-btn ops-btn-sm" disabled title="Sending from the ERP is off for now. Download the Excel and attach it to your mail.">Email to customer</button>}
            {access.can('dsr.download_xlsx.use') && <button type="button" className="ops-btn ops-btn-sm" disabled={!list.length} onClick={() => void download()}>Download Excel</button>}
            <ColumnChooser columns={COLS.filter((c) => c.key !== 'booking' && (rksCo || c.key !== 'payment')).map((c) => ({ key: c.key, label: c.header }))} visible={visible} onChange={setVisible} fixed={['Booking no.']} />
          </>}
        />
      </Card>
      </>}
    </div>
  )
}
