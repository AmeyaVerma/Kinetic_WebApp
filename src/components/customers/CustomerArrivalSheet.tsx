import { useEffect, useMemo, useState } from 'react'
import { useAccess } from '../../lib/access'
import { useCompanyKind } from '../../lib/company'
import { loadPartyNvItems } from '../../pages/kinetic/klNvItems'
import type { NvItem } from '../../pages/kinetic/klNvData'
import { nvSheetKeeps } from '../../pages/kinetic/klNvList'
import { KlNvoccSheet } from '../kinetic/KlNvoccSheet'
import { loadBookings, type OpsBooking } from '../ops/data'
import { OpsCustomerSheet } from '../ops/OpsCustomerSheet'
import { dsrOpen } from '../ops/OpsDsr'
import { useBookingPayStatus } from '../ops/payStatus'
import { Loading } from '../ui/Loading'

/**
 * The arrival sheet of one customer on that customer's page, for the MD view (Siddharth, 31 Dec): the same sheet as in Bookings, with this
 * customer's bookings alone. Kinetic has a second one for its NVOCC imports, shown when the customer has any. No money column, as on the full sheet.
 */
export function CustomerArrivalSheet({ partyId, name }: { partyId: string; name: string }) {
  const access = useAccess(), kind = useCompanyKind()
  const [rows, setRows] = useState<OpsBooking[] | undefined>(undefined)
  const [nv, setNv] = useState<NvItem[] | undefined>(kind === 'kinetic' ? undefined : [])
  const [err, setErr] = useState('')
  useEffect(() => {
    let live = true
    setErr('')
    const failed = (e: unknown) => { if (live) setErr(e instanceof Error && e.message ? e.message : 'The arrival sheet could not be read. Reload the page.') }
    void loadBookings().then((b) => { if (live) setRows(b.filter((x) => x.partyId === partyId && dsrOpen(x))) }, failed)
    if (kind === 'kinetic') void loadPartyNvItems(partyId, name).then((x) => { if (live) setNv(x.filter((b) => b.type === 'Import' && nvSheetKeeps(b.status, !!b.b.cancelled, []))) }, failed)
    return () => { live = false }
  }, [partyId, name, kind])
  const ids = useMemo(() => rows?.map((b) => b.id), [rows])
  const pay = useBookingPayStatus(ids, kind === 'rks')
  const list = useMemo(() => rows?.map((b) => ({ ...b, payStatus: pay.get(b.id) })), [rows, pay])
  if (err) return <div className="ops"><p className="ops-err">{err}</p></div>
  if (!list || !nv) return <Loading />
  if (!list.length && !nv.length) return <p className="text-sm text-muted">No open bookings. Press List to see the closed ones.</p>
  return (
    <div className="ops space-y-6" data-testid="party-arrival-sheet">
      {list.length > 0 && <OpsCustomerSheet key={`f-${partyId}`} rows={list} only={name} />}
      {nv.length > 0 && <KlNvoccSheet key={`n-${partyId}`} items={nv} only={name} canDownload={access.can('kbookings.nvocc_export.use')} />}
    </div>
  )
}
