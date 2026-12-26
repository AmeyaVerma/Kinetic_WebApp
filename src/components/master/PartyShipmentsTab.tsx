import { useBackState } from '../../lib/backState'
import { useEffect, useMemo } from 'react'
import { sortNewestFirst } from '../../lib/bookingOrder'
import { Link } from 'react-router-dom'
import { useDataStore } from '../../store/useDataStore'
import { applyFilters, decidedStatus, emptyFilters, polOf, STATUSES, type BookingFilters } from '../../lib/bookingFilters'
import { containersLabel } from '../../lib/rksBookingStatus'
import { fmtDate } from '../../lib/dates'
import { CsvButton } from '../ui/CsvButton'
import type { FfShipment, Party } from '../../lib/types'

/**
 * R4: every booking this party is on, in any role (customer, shipper, consignee, notify), with tiles, a table and summaries by POL, month and shipper.
 * The bookings come from the same list the Bookings page uses, so the numbers agree with it. No money is shown here (rates and profit stay Admin-only).
 */
const rolesOf = (f: FfShipment, id: string, name: string) => {
  const r: string[] = []
  const n = name.trim().toLowerCase()
  if (f.bookingPartyId === id || (n && (f.customerName ?? '').trim().toLowerCase() === n)) r.push('Customer')
  if (f.shipperPartyId === id || (n && (f.shipper ?? '').trim().toLowerCase() === n)) r.push('Shipper')
  if (f.consigneePartyId === id || (n && (f.consignee ?? '').trim().toLowerCase() === n)) r.push('Consignee')
  if (f.notifyPartyId === id) r.push('Notify')
  return r
}
const monthOf = (f: FfShipment) => (f.dsrBookingRequestSent || f.createdAt || '').slice(0, 7)
const tally = (rows: FfShipment[], key: (f: FfShipment) => string) => {
  const m = new Map<string, number>()
  for (const f of rows) { const k = key(f) || '—'; m.set(k, (m.get(k) ?? 0) + 1) }
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
}

export function PartyShipmentsTab({ party }: { party: Party }) {
  const { ffShipments, fetchFfShipments } = useDataStore()
  useEffect(() => { fetchFfShipments() }, [fetchFfShipments])
  const names = [party.legalName, party.displayName].filter(Boolean)
  const mine = useMemo(() => sortNewestFirst(ffShipments.filter((f) => !f.parentId && !f.isTest && names.some((n) => rolesOf(f, party.id, n).length) )),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ffShipments, party.id, party.legalName, party.displayName])
  const roleText = (f: FfShipment) => Array.from(new Set(names.flatMap((n) => rolesOf(f, party.id, n)))).join(', ')
  const [flt, setFlt] = useBackState<BookingFilters>('party-shipments-tab.flt', emptyFilters())
  const [role, setRole] = useBackState('party-shipments-tab.role', '')
  const rows = useMemo(() => applyFilters(mine, flt).filter((f) => !role || roleText(f).split(', ').includes(role)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mine, flt, role])
  const pick = (k: 'type' | 'status', v: string) => setFlt({ ...flt, [k]: v ? [v] : [] })
  const count = (s: string) => mine.filter((f) => decidedStatus(f) === s).length
  const csv = rows.map((f) => ({ Booking: f.ref, Type: f.bookingType ?? '', Role: roleText(f), Customer: f.customerName, Shipper: f.shipper ?? '', POL: polOf(f), POD: f.destination ?? '', FPOD: f.fpod ?? '', Containers: containersLabel(f) || '', Status: decidedStatus(f), Month: monthOf(f) }))
  const Box = ({ title, data }: { title: string; data: [string, number][] }) => (
    <div className="rounded-card border border-line p-3"><p className="mb-1 text-xs font-semibold text-heading">{title}</p>
      {data.length === 0 ? <p className="text-xs text-muted">—</p> : data.slice(0, 8).map(([k, n]) => <p key={k} className="flex justify-between text-xs"><span className="truncate">{k}</span><span className="font-mono">{n}</span></p>)}</div>
  )
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[['Bookings', mine.length], ['Import', mine.filter((f) => f.bookingType === 'Import').length], ['Export', mine.filter((f) => f.bookingType === 'Export').length], ['Open', count('Open') + count('Booked')], ['Closed', count('Closed')]].map(([l, n]) => (
          <div key={String(l)} className="rounded-card border border-line p-3"><p className="text-[11px] text-muted">{l}</p><p className="text-xl font-bold">{n}</p></div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <select aria-label="Import or Export" className="rounded-input border border-line bg-surface px-2.5 py-1.5" value={flt.type[0] ?? ''} onChange={(e) => pick('type', e.target.value)}><option value="">Import and Export</option><option>Import</option><option>Export</option></select>
        <select aria-label="Status" className="rounded-input border border-line bg-surface px-2.5 py-1.5" value={flt.status[0] ?? ''} onChange={(e) => pick('status', e.target.value)}><option value="">All statuses</option>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select>
        <select aria-label="Role" className="rounded-input border border-line bg-surface px-2.5 py-1.5" value={role} onChange={(e) => setRole(e.target.value)}><option value="">Any role</option>{['Customer', 'Shipper', 'Consignee', 'Notify'].map((s) => <option key={s}>{s}</option>)}</select>
        <span className="text-muted">showing {rows.length} of {mine.length}</span>
        <span className="ml-auto"><CsvButton filename={`${party.code}-shipments`} rows={csv} /></span>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <Box title="By POL" data={tally(rows, polOf)} />
        <Box title="By month" data={tally(rows, monthOf).sort((a, b) => b[0].localeCompare(a[0]))} />
        <Box title="By shipper" data={tally(rows, (f) => f.shipper ?? '')} />
      </div>
      <div className="overflow-x-auto rounded-card border border-line">
        <table className="w-full min-w-[48rem] text-left text-sm">
          <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted"><th className="px-3 py-2">Booking</th><th className="px-3 py-2">Role</th><th className="px-3 py-2">Customer</th><th className="px-3 py-2">Shipper</th><th className="px-3 py-2">POL → POD</th><th className="px-3 py-2">Containers</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Requested</th></tr></thead>
          <tbody>
            {rows.map((f) => (
              <tr key={f.id} className="border-b border-line last:border-0 hover:bg-surface-2/60">
                <td className="px-3 py-2 font-mono text-xs"><Link className="text-link hover:underline" to={`/freight/${f.id}`}>{f.ref}</Link>{f.bookingType && <span className="ml-1.5 rounded-badge bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">{f.bookingType}</span>}</td>
                <td className="px-3 py-2 text-xs">{roleText(f)}</td><td className="px-3 py-2 text-xs">{f.customerName}</td><td className="px-3 py-2 text-xs">{f.shipper ?? '—'}</td>
                <td className="px-3 py-2 text-xs">{polOf(f) || '—'} → {f.destination || '—'}</td><td className="px-3 py-2 text-xs">{containersLabel(f) || '—'}</td>
                <td className="px-3 py-2 text-xs">{decidedStatus(f)}</td><td className="px-3 py-2 text-xs">{monthOf(f) ? fmtDate(f.dsrBookingRequestSent || f.createdAt) : '—'}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={8} className="px-4 py-6 text-center text-sm text-muted">No bookings for this party{mine.length ? ' with these filters' : ' yet'}.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}
