import { useEffect, useState } from 'react'
import { EnquiryReports } from '../enquiries/EnquiryReports'
import type { OpsRow } from '../reports/ops/opsReportData'
import type { Scope } from '../reports/ops/ReadyReports'
import { loadKlNvoccOpsRows } from './klEnquiries'

/**
 * Change 6 at Kinetic (19 Dec 2026): the Reports page's Enquiries tab (Admin only), the same report as RKS. The page's rows at
 * Kinetic are freight jobs (KLF), so the NVOCC bookings are read here and counted beside them as bookings.
 */
export function KlEnquiryReports({ rows, scope }: { rows: OpsRow[]; scope: Scope }) {
  const [nv, setNv] = useState<OpsRow[] | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let live = true
    void loadKlNvoccOpsRows().then((r) => { if (live) setNv(r) }, (e: unknown) => { if (live) { setErr(e instanceof Error ? e.message : 'The NVOCC bookings could not be read.'); setNv([]) } })
    return () => { live = false }
  }, [])
  if (!nv) return <p className="py-10 text-center text-[12px] text-text-muted">Reading the NVOCC bookings…</p>
  return (
    <div className="space-y-3">
      {err && <p className="rounded-card border border-border bg-surface px-4 py-3 text-[12px] text-danger">NVOCC bookings are left out: {err}</p>}
      <p className="text-[12px] text-text-muted">Bookings here are freight jobs and NVOCC bookings together.</p>
      <EnquiryReports rows={[...rows, ...nv]} scope={scope} />
    </div>
  )
}
