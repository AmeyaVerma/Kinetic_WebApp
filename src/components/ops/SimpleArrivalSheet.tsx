import { useMemo } from 'react'
import { ArrowLeft } from 'lucide-react'
import { OpsPage } from './ui'
import { OpsCustomerSheet } from './OpsCustomerSheet'
import { dsrOpen } from './OpsDsr'
import { useBookingPayStatus } from './payStatus'
import { useCompanyKind } from '../../lib/company'
import type { OpsBooking } from './data'

/** The arrival sheet on the simple view (Siddharth, 24 Dec, for the MD): one press from his Bookings, the same sheet everyone sends, with its filters, by ETD POL. */
export function SimpleArrivalSheet({ rows, err, onBack }: { rows: OpsBooking[] | undefined; err: string; onBack: () => void }) {
  const open = useMemo(() => rows?.filter(dsrOpen), [rows])
  const ids = useMemo(() => open?.map((b) => b.id), [open])
  const pay = useBookingPayStatus(ids, useCompanyKind() === 'rks')
  const list = useMemo(() => open?.map((b) => ({ ...b, payStatus: pay.get(b.id) })), [open, pay])
  return (
    <OpsPage title="Arrival sheet" sub="Open shipments and the latest update on each, by ETD POL" actions={<button type="button" className="ops-btn" onClick={onBack}><ArrowLeft size={15} aria-hidden="true" />All bookings</button>}>
      {err ? <p className="ops-err">{err}</p> : <OpsCustomerSheet rows={list} />}
    </OpsPage>
  )
}
