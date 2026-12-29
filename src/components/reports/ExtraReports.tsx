import { useBackState } from '../../lib/backState'
import { useEffect, useMemo, useState } from 'react'
import { Card } from '../ui/Card'
import { CsvButton } from '../ui/CsvButton'
import { Tabs } from '../ui/Tabs'
import { supabase } from '../../lib/supabaseClient'
import { useDataStore } from '../../store/useDataStore'
import { latestEstimate } from '../../lib/mnr'
import { fmtDate } from '../../lib/dates'

const TH = 'px-4 py-2.5 text-left text-[11px] font-medium uppercase tracking-wide text-muted'
const TD = 'px-4 py-2.5 text-sm'
const inr = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 0 })

interface Bill {
  id: string
  vendor_name: string | null
  bill_no: string
  bill_date: string
  amount_inr: number | string
  status: string
  ff_shipment_id: string
}

/**
 * The three reports that were waiting on real tables (REQ-162). Payables ageing
 * reads vendor_bills; MNR cost per container reads the repair jobs; utilisation
 * and CSC compliance read the fleet. Every total is the sum of the rows listed
 * under it.
 */
export function ExtraReports() {
  const [tab, setTab] = useBackState('extra-reports.tab', 'payables')
  return (
    <div className="space-y-4">
      <Tabs
        tabs={[
          { key: 'payables', label: 'Payables ageing' },
          { key: 'mnrcost', label: 'M&R cost per container' },
          { key: 'fleet', label: 'Utilisation and CSC' },
        ]}
        active={tab}
        onChange={setTab}
      />
      {tab === 'payables' && <Payables />}
      {tab === 'mnrcost' && <MnrCost />}
      {tab === 'fleet' && <FleetReport />}
    </div>
  )
}

function Payables() {
  const [bills, setBills] = useState<Bill[]>([])
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    void (async () => {
      const { data } = await supabase.from('vendor_bills').select('id, vendor_name, bill_no, bill_date, amount_inr, status, ff_shipment_id').in('status', ['Matched', 'Variance']).order('bill_date')
      setBills((data as Bill[]) ?? [])
      setLoading(false)
    })()
  }, [])

  const rows = useMemo(
    () =>
      bills.map((b) => {
        const age = Math.floor((Date.now() - new Date(b.bill_date).getTime()) / 86_400_000)
        const bucket = age <= 30 ? '0-30' : age <= 60 ? '31-60' : age <= 90 ? '61-90' : '90+'
        return { ...b, age, bucket, amount: Number(b.amount_inr) }
      }),
    [bills],
  )
  const buckets = ['0-30', '31-60', '61-90', '90+']
  const total = rows.reduce((a, r) => a + r.amount, 0)
  const csv = rows.map((r) => ({ Vendor: r.vendor_name ?? '', 'Bill no': r.bill_no, 'Bill date': fmtDate(r.bill_date), 'Age (days)': r.age, Bucket: r.bucket, 'Amount (INR)': r.amount, Status: r.status }))

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
        <div className="flex flex-wrap gap-5 text-xs">
          {buckets.map((b) => (
            <span key={b}>{b} days <span className="font-mono font-semibold text-heading">₹{inr(rows.filter((r) => r.bucket === b).reduce((a, r) => a + r.amount, 0))}</span></span>
          ))}
          <span>Total payable <span className="font-mono font-semibold text-heading">₹{inr(total)}</span></span>
        </div>
        <CsvButton filename="payables-ageing" rows={csv} />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead><tr className="border-b border-line"><th className={TH}>Vendor</th><th className={TH}>Bill</th><th className={TH}>Date</th><th className={TH}>Age</th><th className={TH}>Bucket</th><th className={`${TH} text-right`}>Amount (INR)</th><th className={TH}>Status</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-line last:border-0">
                <td className={TD}>{r.vendor_name ?? '—'}</td><td className={`${TD} font-mono text-xs`}>{r.bill_no}</td><td className={TD}>{fmtDate(r.bill_date)}</td>
                <td className={TD}>{r.age} days</td><td className={TD}>{r.bucket}</td><td className={`${TD} text-right font-mono`}>{inr(r.amount)}</td><td className={TD}>{r.status === 'Variance' ? 'Waiting for approval' : 'Unpaid'}</td>
              </tr>
            ))}
            {!loading && rows.length === 0 && <tr><td colSpan={7} className="px-5 py-8 text-center text-sm text-muted">No unpaid vendor bills.</td></tr>}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

function MnrCost() {
  const { mnrJobs } = useDataStore()
  const rows = useMemo(() => {
    const by = new Map<string, { container: string; jobs: number; approved: number; pending: number }>()
    for (const j of mnrJobs) {
      const e = latestEstimate(j)
      const r = by.get(j.containerNo) ?? { container: j.containerNo, jobs: 0, approved: 0, pending: 0 }
      r.jobs += 1
      if (e) {
        if (e.status === 'Approved' || e.status === 'Auto-approved') r.approved += e.total
        else if (e.status === 'Submitted') r.pending += e.total
      }
      by.set(j.containerNo, r)
    }
    return [...by.values()].sort((a, b) => b.approved - a.approved)
  }, [mnrJobs])
  const total = rows.reduce((a, r) => a + r.approved, 0)
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between border-b border-line px-5 py-3">
        <span className="text-xs">Approved repair cost <span className="font-mono font-semibold text-heading">₹{inr(total)}</span> across {rows.length} container(s)</span>
        <CsvButton filename="mnr-cost-per-container" label="Download M&R cost per container (CSV)" rows={rows.map((r) => ({ Container: r.container, Jobs: r.jobs, 'Approved cost (INR)': r.approved, 'Awaiting approval (INR)': r.pending }))} />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead><tr className="border-b border-line"><th className={TH}>Container</th><th className={TH}>Jobs</th><th className={`${TH} text-right`}>Approved (INR)</th><th className={`${TH} text-right`}>Awaiting approval (INR)</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.container} className="border-b border-line last:border-0"><td className={`${TD} font-mono text-xs`}>{r.container}</td><td className={TD}>{r.jobs}</td><td className={`${TD} text-right font-mono`}>{inr(r.approved)}</td><td className={`${TD} text-right font-mono`}>{inr(r.pending)}</td></tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={4} className="px-5 py-8 text-center text-sm text-muted">No repair jobs recorded yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

function FleetReport() {
  const { fleet } = useDataStore()
  const today = Date.now()
  const csc = useMemo(
    () =>
      fleet
        .filter((f) => f.cscExpiry)
        .map((f) => ({ f, days: Math.floor((new Date(f.cscExpiry).getTime() - today) / 86_400_000) }))
        .filter((x) => x.days <= 90)
        .sort((a, b) => a.days - b.days),
    [fleet, today],
  )
  const byStatus = useMemo(() => {
    const m = new Map<string, number>()
    for (const f of fleet) m.set(f.status, (m.get(f.status) ?? 0) + 1)
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }, [fleet])
  const idle = fleet.filter((f) => f.lastUsedDate && today - new Date(f.lastUsedDate).getTime() > 180 * 86_400_000).length
  const active = fleet.filter((f) => f.status === 'On Hire' || f.status === 'Under Repair').length

  return (
    <div className="space-y-4">
      <Card className="p-5">
        <div className="flex flex-wrap gap-6 text-sm">
          <span>Fleet <span className="font-semibold text-heading">{fleet.length}</span></span>
          <span>Utilised (on hire or in repair) <span className="font-semibold text-heading">{fleet.length ? Math.round((active / fleet.length) * 100) : 0}%</span></span>
          <span>Idle over 6 months <span className="font-semibold text-heading">{idle}</span></span>
        </div>
        <div className="mt-3 flex flex-wrap gap-4 text-xs text-muted">{byStatus.map(([s, n]) => <span key={s}>{s}: <span className="font-semibold text-heading">{n}</span></span>)}</div>
        <p className="mt-3 text-[11px] text-muted">On-hire days per container need hire and off-hire movements, which nothing records yet. Each container below says so rather than showing a guessed number; utilisation above is the share of the fleet by current status.</p>
      </Card>
      <Card className="overflow-hidden">
        <div className="max-h-64 overflow-y-auto">
          <table className="w-full">
            <thead><tr className="border-b border-line"><th className={TH}>Container</th><th className={TH}>Status</th><th className={TH}>On-hire days</th></tr></thead>
            <tbody>
              {fleet.slice(0, 200).map((f) => (
                <tr key={f.id} className="border-b border-line last:border-0"><td className={`${TD} font-mono text-xs`}>{f.containerNo}</td><td className={TD}>{f.status}</td><td className={`${TD} text-muted`}>no movement history recorded</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-5 py-3">
          <span className="text-xs">CSC plate expiring within 90 days or already expired: <span className="font-semibold text-heading">{csc.length}</span></span>
          <CsvButton filename="csc-compliance" label="Download CSC compliance (CSV)" rows={csc.map((x) => ({ Container: x.f.containerNo, Type: x.f.isoType, 'CSC expiry': fmtDate(x.f.cscExpiry), 'Days left': x.days }))} />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead><tr className="border-b border-line"><th className={TH}>Container</th><th className={TH}>Type</th><th className={TH}>CSC expiry</th><th className={TH}>Days left</th></tr></thead>
            <tbody>
              {csc.map((x) => (
                <tr key={x.f.id} className="border-b border-line last:border-0"><td className={`${TD} font-mono text-xs`}>{x.f.containerNo}</td><td className={TD}>{x.f.isoType}</td><td className={TD}>{fmtDate(x.f.cscExpiry)}</td><td className={TD}>{x.days < 0 ? `${-x.days} overdue` : x.days}</td></tr>
              ))}
              {csc.length === 0 && <tr><td colSpan={4} className="px-5 py-8 text-center text-sm text-muted">No CSC plate due in the next 90 days.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}
