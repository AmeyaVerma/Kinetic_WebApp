import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, ArrowUpRight, CheckCircle2 } from 'lucide-react'
import { Modal } from '../../ui/Modal'
import { fmtDay } from '../../ui/format'
import { useUrlParam } from '../../../lib/useUrlState'
import { isRksCompany } from '../../../lib/company'
import { useDataStore } from '../../../store/useDataStore'
import { amountIn } from '../shared'
import { FinTable, RuleNote, type FinCol } from './ui'
import { inr, inrShort } from './staffFinanceCalc'
import { zohoOpenButPaid, type ZohoOpen } from './staffFinanceApi'

/** The Invoicing tab of a booking, NVOCC or freight. */
const invoicesOf = (ref: string) => `/${useDataStore.getState().bookings.some((b) => b.bookingRef === ref) ? 'nvocc' : 'freight'}/${encodeURIComponent(ref)}?tab=invoicing`

/**
 * F138: invoices Paid here with money still open in Zoho. The nightly check found them, but no screen showed them. Read from the ERP's copy of Zoho Books, which
 * is at most ten minutes old. Only this one comparison: not a list of everything that may be wrong.
 */
export function ZohoOpenCard() {
  const nav = useNavigate()
  const [open, setOpen] = useUrlParam<'' | 'list'>('zopen', '', (v) => v === 'list')
  const [rows, setRows] = useState<ZohoOpen[] | null | undefined>(undefined)
  useEffect(() => { let live = true; void zohoOpenButPaid().then((r) => { if (live) setRows(r) }, () => { if (live) setRows(null) }); return () => { live = false } }, [])
  if (!rows || (!rows.length && !isRksCompany())) return null // another company without a Zoho link has nothing to say here (SQL 3679)
  const sum = rows.reduce((a, r) => a + r.zoho_open_inr, 0), n = rows.length
  const color = n ? 'var(--warning)' : 'var(--success)'
  const cols: FinCol<ZohoOpen>[] = [
    { key: 'no', label: 'Invoice', value: (r) => r.number },
    { key: 'open', label: 'Still open in Zoho', num: true, value: (r) => r.zoho_open_inr, render: (r) => <b>{amountIn(r.currency, r.zoho_open)}</b> },
    { key: 'party', label: 'Customer', value: (r) => r.party },
    { key: 'total', label: 'Invoice total', num: true, value: (r) => r.total, render: (r) => amountIn(r.currency, r.total, 0) },
    { key: 'paid', label: 'Received here on', value: (r) => r.paid_on ?? '', render: (r) => fmtDay(r.paid_on) },
    { key: 'ref', label: 'UTR', value: (r) => r.payment_ref },
    { key: 'booking', label: 'Booking', value: (r) => r.booking_ref ?? '' },
  ]
  return (
    <>
      <button type="button" disabled={!n} onClick={() => setOpen('list')} data-testid="zoho-open-card" style={{ borderColor: `color-mix(in srgb, ${color} 55%, transparent)` }}
        className="group flex w-full flex-wrap items-center gap-x-4 gap-y-2 rounded-[14px] border bg-surface px-5 py-4 text-left transition-colors enabled:hover:bg-surface-head focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
        <span style={{ color }}>{n ? <AlertTriangle size={15} /> : <CheckCircle2 size={15} />}</span>
        <span className="min-w-0 flex-1 basis-44">
          <span className="block text-[14px] font-semibold text-text">Paid here, still open in Zoho</span>
          <span className="block text-[12px] text-text-muted">{n ? `${n} invoice${n === 1 ? '' : 's'}. The payment is not entered in Zoho yet, or only part of it.` : 'Every paid invoice is settled in Zoho too.'}</span>
        </span>
        {n > 0 && <span className="flex items-center gap-2 text-[22px] font-bold tabular-nums text-text">{sum < 1000 ? inr(sum) : inrShort(sum)}<ArrowUpRight size={15} className="text-text-muted transition group-hover:text-accent" /></span>}
      </button>
      <Modal wide open={open === 'list' && n > 0} onClose={() => setOpen('')} title="Paid here, still open in Zoho" subtitle="Largest first. Differences below one rupee are left out.">
        <div className="space-y-3">
          <RuleNote>Enter the payment in Zoho, and the invoice leaves this list within a few minutes. If the payment was wrong here, an admin voids it on the invoice. Click a line to open its booking's invoices.</RuleNote>
          <FinTable title="Paid here, still open in Zoho" rows={rows} cols={cols} initialSort={{ col: 'open', desc: true }} empty="Nothing to settle." href={(r) => (r.booking_ref ? invoicesOf(r.booking_ref) : undefined)} onRow={(r) => { if (r.booking_ref) nav(invoicesOf(r.booking_ref)) }} />
        </div>
      </Modal>
    </>
  )
}
