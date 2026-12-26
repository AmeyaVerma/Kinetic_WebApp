import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Card, CardHeader } from '../../ui/Card'
import { fmtDate } from '../../../lib/dates'
import { loadPortInvoices, money, type PortInvoice } from '../../../pages/kinetic/klPort'

/** The surveyor's port charges of one booking (SQL 3543). Shown only when there are some, and only to people who may see purchase invoices. */
export function PortCostsCard({ bookingId }: { bookingId: string }) {
  const [rows, setRows] = useState<PortInvoice[]>([])
  useEffect(() => { let live = true; void loadPortInvoices({ bookingId }).then((r) => { if (live) setRows(r.error || r.missing ? [] : r.rows) }); return () => { live = false } }, [bookingId])
  if (!rows.length) return null
  return (
    <Card data-testid="port-costs"><CardHeader title="Port charges of this booking" action={<Link className="text-fs-body font-semibold text-link hover:underline max-md:py-2" to="/port-invoices">All port invoices</Link>} />
      <ul className="divide-y divide-border border-t border-border">{rows.map((r) => <li key={r.id} className="flex flex-wrap justify-between gap-x-4 gap-y-1 px-5 py-2.5 text-fs-body text-text"><span><Link className="font-semibold text-link hover:underline" to={`/port-invoices?id=${r.id}`}>{r.no}</Link> of {r.vendor}, {fmtDate(r.date)}<span className="block text-fs-caption text-text-2">{r.bookings[0]?.boxes} container{r.bookings[0]?.boxes === 1 ? '' : 's'} of this booking, before tax{r.paid ? ', paid' : ''}</span></span><b className="font-semibold tabular-nums">{money(r.currency, r.bookings[0]?.amount)}</b></li>)}</ul></Card>
  )
}
