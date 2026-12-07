import { useEffect, useMemo } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { FilterChips } from '../components/ui/FilterChips'
import { useDataStore } from '../store/useDataStore'
import { useAuthStore, useCurrentUser } from '../store/useAuthStore'
import { effectiveAccess } from '../lib/rbac'
import { deriveStatus } from '../lib/milestones'
import { fmtDate } from '../lib/dates'
import { NvoccPage } from './NvoccPage'
import { FreightPage } from './FreightPage'

/**
 * K3: ONE Bookings panel for Kinetic with an All / NVOCC / Freight forwarding switch. NVOCC and Freight forwarding keep their own pages (own lifecycle, own rules);
 * this page puts them under one menu item and, on All, lists both kinds in one table with a Type column. No money is shown on All (rates and profit stay Admin-only).
 * The choice lives in the address (?type=) so Back and links work.
 */
const TYPES = ['All', 'NVOCC', 'Freight forwarding'] as const
type T = (typeof TYPES)[number]
const KEY: Record<T, string> = { All: 'all', NVOCC: 'nvocc', 'Freight forwarding': 'ff' }

export function KineticBookingsPage() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const me = useCurrentUser()
  const asRole = useAuthStore((s) => s.viewAsRole)
  const role = asRole ?? me?.role ?? 'admin'
  const overrides = asRole ? undefined : me?.overrides
  const canNvocc = effectiveAccess(role, overrides, 'nvocc') !== 'none'
  const canFf = effectiveAccess(role, overrides, 'freight') !== 'none'
  const options = TYPES.filter((t) => t === 'All' ? canNvocc || canFf : t === 'NVOCC' ? canNvocc : canFf)
  const raw = params.get('type') ?? 'all'
  const current: T = options.find((t) => KEY[t] === raw) ?? options[0] ?? 'All'
  const setType = (t: T) => setParams((p) => { const n = new URLSearchParams(p); n.set('type', KEY[t]); n.delete('new'); return n }, { replace: true })

  const { bookings, ffShipments, milestones, fetchBookings, fetchFfShipments } = useDataStore()
  useEffect(() => { fetchBookings(); fetchFfShipments() }, [fetchBookings, fetchFfShipments])

  const rows = useMemo(() => {
    const out: { key: string; type: string; ref: string; customer: string; route: string; status: string; etd: string; to: string }[] = []
    if (canNvocc) for (const b of bookings) {
      if (b.module !== 'nvocc' || b.demo || b.isTest) continue
      out.push({ key: `n${b.id}`, type: 'NVOCC', ref: b.bookingRef, customer: b.bookingPartyName, route: `${b.pol || '—'} → ${b.pod || '—'}`,
        status: deriveStatus(b.direction, milestones.filter((m) => m.bookingId === b.id), b.cancelled), etd: b.etd, to: `/nvocc/${b.id}` })
    }
    if (canFf) for (const f of ffShipments) {
      if (f.parentId || f.isTest) continue
      out.push({ key: `f${f.id}`, type: 'Freight forwarding', ref: f.ref, customer: f.customerName, route: `${f.portOfLoading || f.origin || '—'} → ${f.destination || '—'}`,
        status: f.lcStage ?? f.stage ?? '', etd: f.polEtd ?? '', to: `/freight/${f.id}` })
    }
    return out.sort((a, b) => a.ref.localeCompare(b.ref)).reverse()
  }, [bookings, ffShipments, milestones, canNvocc, canFf])

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Bookings</h1>
        <div className="flex items-center gap-2">
          {canNvocc && <Button size="sm" variant="secondary" onClick={() => setParams({ type: 'nvocc', new: '1' }, { replace: true })}><Plus size={14} /> New NVOCC booking</Button>}
          {canFf && <Button size="sm" onClick={() => setParams({ type: 'ff', new: '1' }, { replace: true })}><Plus size={14} /> New freight booking</Button>}
        </div>
      </div>
      <FilterChips options={options} value={current} onChange={setType} counts={{ All: rows.length }} />
      {current === 'NVOCC' && <NvoccPage />}
      {current === 'Freight forwarding' && <FreightPage />}
      {current === 'All' && (
        <Card className="overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
                <th className="px-4 py-2.5">Type</th><th className="px-3">Booking</th><th className="px-3">Customer</th><th className="px-3">Route</th><th className="px-3">Status</th><th className="px-3">ETD</th>
              </tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key} onClick={() => navigate(r.to)} className="cursor-pointer border-b border-line hover:bg-hov">
                    <td className="px-4 py-2.5"><span className="rounded-badge bg-primary/10 px-1.5 py-0.5 text-[11px] font-semibold text-primary">{r.type}</span></td>
                    <td className="px-3 font-semibold text-ink">{r.ref}</td><td className="px-3">{r.customer}</td><td className="px-3">{r.route}</td>
                    <td className="px-3">{r.status}</td><td className="px-3">{r.etd ? fmtDate(r.etd) : '—'}</td>
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-sm text-muted">No bookings yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  )
}
