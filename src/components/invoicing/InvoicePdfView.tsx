import { useEffect, useRef, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Button } from '../ui/Button'
import { PdfPages } from '../ui/PdfPages'
import { buildInvoicePdf } from './InvoicePdfButton'
import { logExport } from '../../lib/exportLog'
import { reportRenderError } from '../../lib/errorTracking'
import { fmtDate } from '../../lib/dates'
import { daysLate, owedAmount, type OwedInvoice } from '../../lib/outstandingByCustomer'

/**
 * One unpaid invoice, for reading only (Siddharth, 22 Dec: "so he can see which invoice is pending( only pdfs)"): the customer, what is
 * still owed and the invoice PDF. Nothing here edits, records a payment or opens the booking.
 */
export function InvoicePdfView({ inv, customer, onClose, full }: { inv: OwedInvoice; customer: string; onClose: () => void; /** fills the phone screen */ full: boolean }) {
  const [blob, setBlob] = useState<Blob | null>(null)
  const [name, setName] = useState('invoice')
  const [err, setErr] = useState('')
  const [again, setAgain] = useState(0)
  const top = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    let live = true
    setBlob(null); setErr('')
    buildInvoicePdf(inv.id).then(
      (x) => { if (live) { setBlob(x.blob); setName(x.name); logExport('pdf', x.name) } },
      (e: unknown) => {
        if (!live) return
        if (e instanceof Error && e.name === 'TdsLetterBlock') { setErr(e.message); return }
        reportRenderError(e instanceof Error ? e : new Error(String(e)), `Invoice PDF ${inv.id}`)
        setErr('The invoice PDF could not be made.')
      })
    return () => { live = false }
  }, [inv.id, again])
  useEffect(() => { top.current?.focus({ preventScroll: true }) }, [inv.id])

  const part = inv.total - inv.balance > 0.005
  const owed = (
    <p data-testid="owed-total" className={`font-bold tabular-nums text-text ${full ? 'mt-0.5 text-[18px]' : 'shrink-0 pt-0.5 text-right text-[20px]'}`}>
      <span className="text-fs-caption font-semibold text-text-muted">{inv.currency}</span> {owedAmount(inv.currency, inv.balance)}
      {part && <span className="block text-fs-caption font-medium text-text-muted">still owed of {owedAmount(inv.currency, inv.total)}</span>}
    </p>
  )
  return (
    <section aria-label={`${inv.doc} ${inv.ref}`} data-testid="owed-pdf" className={full
      ? 'fixed inset-0 z-[110] flex flex-col bg-bg pt-[env(safe-area-inset-top)]'
      : 'flex h-full min-h-0 flex-col overflow-hidden rounded-card border border-border bg-surface shadow-card'}>
      <header className="flex items-start gap-2 border-b border-border px-3 py-2.5 md:px-5 md:py-4">
        {full && <button type="button" onClick={onClose} aria-label="Back to the list" className="-ml-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-btn text-text hover:bg-accent-tint"><ArrowLeft size={20} /></button>}
        <div className="min-w-0 flex-1">
          <h2 ref={top} tabIndex={-1} style={{ outline: 'none', boxShadow: 'none' }} className="truncate text-fs-section font-semibold text-text md:text-[18px]">{customer}</h2>
          <p className="truncate text-fs-table text-text-muted">{inv.doc} {inv.ref}{inv.booking && inv.booking !== inv.ref ? ` · ${inv.booking}` : ''}</p>
          {full && owed}
          <p className="text-fs-table text-text-muted">{inv.due ? `Due ${fmtDate(inv.due)}` : ''}{inv.days > 0 && <span className="font-semibold text-danger"> · {daysLate(inv.days)}</span>}</p>
        </div>
        {!full && owed}
      </header>
      {err
        ? <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center"><p role="alert" className="text-fs-body text-text">{err}</p><Button variant="secondary" onClick={() => setAgain((n) => n + 1)}>Try again</Button></div>
        : <PdfPages blob={blob} name={name} className="flex-1 pb-[env(safe-area-inset-bottom)]" />}
    </section>
  )
}
