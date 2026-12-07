import { useEffect, useMemo, useState } from 'react'
import { SavedFilters } from '../components/list/SavedFilters'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Plus, ArrowRight, Ship, PackageCheck, PackageOpen, Truck, CheckCircle2, FileText } from 'lucide-react'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { StatKpi } from '../components/ui/StatKpi'
import { CsvButton } from '../components/ui/CsvButton'
import { StatusChip } from '../components/ui/StatusChip'
import { DocStatusChip } from '../components/ui/DocStatusChip'
import { NewBookingWizard } from '../components/nvocc/NewBookingWizard'
import { useDataStore } from '../store/useDataStore'
import { useAuthStore, useCurrentUser } from '../store/useAuthStore'
import { deriveStatus, latestActivityLabel, toChipStatus } from '../lib/milestones'
import * as kpi from '../lib/kpi'
import { docStatusOf } from '../lib/docStatus'
import { supabase } from '../lib/supabaseClient'

export function NvoccPage() {
  const navigate = useNavigate()
  const [wizardOpen, setWizardOpen] = useState(false)
  const [nvParams, setNvParams] = useSearchParams()
  // K3: the Bookings page's "New NVOCC booking" arrives as ?new=1
  useEffect(() => {
    if (nvParams.get('new') === '1') { setWizardOpen(true); setNvParams((p) => { const n = new URLSearchParams(p); n.delete('new'); return n }, { replace: true }) }
  }, [nvParams, setNvParams])

  const { bookings, milestones, containerActivities, blStates, fetchBookings, fetchContainerActivities, fetchBlStates } =
    useDataStore()

  useEffect(() => {
    fetchBookings()
    fetchContainerActivities()
    fetchBlStates()
  }, [fetchBookings, fetchContainerActivities, fetchBlStates])

  const nvoccBookings = useMemo(
    () => bookings.filter((b) => b.module === 'nvocc'),
    [bookings],
  )

  // The historical CSV rows are real history but were never placed in this
  // system, so counting them would overstate the business. They stay
  // visible behind a toggle -- and because the toggle drives the cards and
  // the table together, a card always equals the rows beneath it, which is
  // what the spec's acceptance checklist asks for.
  // Test records are hidden by default; an Admin can show them, and then the cards and the table both include them.
  const [showTest, setShowTest] = useState(false)
  const me = useCurrentUser()
  const asRole = useAuthStore((s) => s.viewAsRole)
  const isAdmin = (asRole ?? me?.role) === 'admin'
  const liveBookings = useMemo(() => nvoccBookings.filter((b) => !b.demo && !b.isTest), [nvoccBookings])
  const testCount = nvoccBookings.filter((b) => !b.demo && b.isTest).length
  const shown = showTest ? nvoccBookings.filter((b) => !b.demo) : liveBookings

  /**
   * Every figure here comes from src/lib/kpi.ts, which is also what the
   * table below filters on. The cards used to answer a different question
   * from the column beside them -- BL Drafts read the milestone ladder while
   * the Documentation column read the BL's own lifecycle, so the card said 0
   * against twenty-odd rows marked Draft (spec M6).
   */
  const counted = useMemo(() => kpi.totalBookings(shown), [shown])

  // K9: the three numbers (our booking, the carrier's booking number, the MBL) are all searchable here.
  const [find, setFind] = useState('')
  const [carrierNos, setCarrierNos] = useState<Record<string, string>>({})
  useEffect(() => {
    void (async () => {
      const { data } = await supabase.from('bls').select('booking_id, carrier_booking_no').not('carrier_booking_no', 'is', null)
      const m: Record<string, string> = {}
      for (const r of (data ?? []) as { booking_id: string; carrier_booking_no: string }[]) m[r.booking_id] = `${m[r.booking_id] ?? ''} ${r.carrier_booking_no}`
      setCarrierNos(m)
    })()
  }, [])
  const listed = useMemo(() => {
    const q = find.trim().toLowerCase()
    if (!q) return counted
    return counted.filter((b) => [b.bookingRef, b.mblNo, b.hblNo, carrierNos[b.id], b.customerReference, b.bookingPartyName].some((v) => (v ?? '').toLowerCase().includes(q)))
  }, [counted, find, carrierNos])

  const kpis = useMemo(
    () => ({
      total: counted.length,
      exports: kpi.byDirection(counted, 'Export').length,
      imports: kpi.byDirection(counted, 'Import').length,
      inTransit: kpi.inTransit(counted, milestones).length,
      delivered: kpi.deliveredOrArrived(counted, milestones).length,
      blDrafts: kpi.blDrafts(counted, blStates).length,
    }),
    [counted, milestones, blStates],
  )

  const bookingRows = useMemo(
    () =>
      counted.map((b) => {
        const entries = milestones.filter((m) => m.bookingId === b.id)
        const bl = blStates.find((x) => x.bookingId === b.id)
        return {
          'Booking Ref': b.bookingRef,
          Direction: b.direction,
          POL: b.pol,
          POD: b.pod,
          Vessel: b.vesselName,
          Voyage: b.voyageNo,
          Customer: b.bookingPartyName,
          'Latest Activity': latestActivityLabel(containerActivities[b.id]),
          'Documentation Status': docStatusOf(bl),
          Status: deriveStatus(b.direction, entries, b.cancelled),
        }
      }),
    [counted, milestones, containerActivities, blStates],
  )

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">NVOCC</h1>
          <p className="mt-1 text-sm text-muted">
            We own the BL — carrier of record. Booking → costing (Admin only) → BL → Financial closure.
          </p>
        </div>
        <Button onClick={() => setWizardOpen(true)}>
          <Plus size={15} /> New booking
        </Button>
      </div>

      {/* KPI row */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        <StatKpi label="Total Bookings" value={kpis.total} icon={<Ship size={17} />} tint="#ECFDF5" color="#10B981" />
        <StatKpi label="Exports" value={kpis.exports} icon={<PackageCheck size={17} />} tint="#EEF2FF" color="#6366F1" />
        <StatKpi label="Imports" value={kpis.imports} icon={<PackageOpen size={17} />} tint="#FDF2F8" color="#DB2777" />
        <StatKpi label="In Transit" value={kpis.inTransit} icon={<Truck size={17} />} tint="#EFF6FF" color="#3B82F6" />
        <StatKpi label="Delivered / Arrived" value={kpis.delivered} icon={<CheckCircle2 size={17} />} tint="#F5F3FF" color="#8B5CF6" />
        <StatKpi label="BL Drafts" value={kpis.blDrafts} icon={<FileText size={17} />} tint="#FEFCE8" color="#F59E0B" />
      </div>

      {isAdmin && testCount > 0 && (
        <label className="flex cursor-pointer items-center gap-2 text-xs text-muted">
          <input type="checkbox" className="accent-primary" checked={showTest} onChange={(e) => setShowTest(e.target.checked)} />
          Show {testCount} test booking{testCount === 1 ? '' : 's'}. They are left out of the list and the figures unless you tick this.
        </label>
      )}

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
          <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search booking no., carrier booking no., MBL, HBL or customer"
            className="h-9 w-full max-w-md rounded-btn border border-line bg-surface px-3 text-sm focus:border-primary focus:outline-none" />
          <SavedFilters<{ find: string }> screen="nvocc" current={{ find }} onApply={(x) => setFind(x.find ?? '')} />
          <Link to="/tracker" className="text-xs font-medium text-link hover:underline">Filter, save and page in Tracker →</Link>
          <CsvButton filename="nvocc-bookings" rows={bookingRows} />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
                <th className="px-5 py-3 font-medium">Booking Ref</th>
                <th className="px-3 py-3 font-medium">Direction</th>
                <th className="px-3 py-3 font-medium">POL → POD</th>
                <th className="px-3 py-3 font-medium">Vessel / Voyage</th>
                <th className="px-3 py-3 font-medium">Customer</th>
                <th className="px-3 py-3 font-medium">Latest Activity</th>
                <th className="px-3 py-3 font-medium">Documentation</th>
                <th className="px-3 py-3 font-medium">Status</th>
                <th className="px-5 py-3" />
              </tr>
            </thead>
            <tbody>
              {listed.map((b) => {
                const entries = milestones.filter((m) => m.bookingId === b.id)
                const status = deriveStatus(b.direction, entries, b.cancelled)
                const bl = blStates.find((x) => x.bookingId === b.id)
                return (
                  <tr
                    key={b.id}
                    onClick={() => navigate(`/nvocc/${b.id}`)}
                    className="cursor-pointer border-b border-line last:border-0 hover:bg-surface-2/60"
                  >
                    <td className="px-5 py-3 font-mono text-xs font-medium text-link">
                      {b.bookingRef}
                      {b.demo && (
                        <span className="ml-2 rounded-badge bg-surface-2 px-1.5 py-0.5 font-sans text-[9px] font-bold uppercase tracking-wide text-muted">
                          Demo
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-xs text-body">{b.direction}</td>
                    <td className="px-3 py-3 text-xs text-body">{b.pol} → {b.pod}</td>
                    <td className="px-3 py-3 text-xs text-body">{b.vesselName} / {b.voyageNo}</td>
                    <td className="px-3 py-3 text-xs text-body">{b.bookingPartyName}</td>
                    <td className="px-3 py-3 text-xs text-body">{latestActivityLabel(containerActivities[b.id])}</td>
                    <td className="px-3 py-3"><DocStatusChip status={docStatusOf(bl)} /></td>
                    <td className="px-3 py-3"><StatusChip status={toChipStatus(status)} /></td>
                    <td className="px-5 py-3 text-right">
                      <ArrowRight size={15} className="inline text-muted" />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <NewBookingWizard
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        onCreated={(id) => {
          setWizardOpen(false)
          navigate(`/nvocc/${id}`)
        }}
      />
    </div>
  )
}
