import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, ChevronDown } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { isKineticCompany } from '../../lib/company'

/**
 * The proforma against its booking (Siddharth, 24 Dec, SQL 3060): customer, GSTIN, containers, sell rate, exchange rate, GST, BL number and line charges not billed on. The sender sees it before
 * sending; Siddharth, Seema ma'am and Capt. sir see it on the approval. It only points things out. The buy is never read; the database decides who may read a rate.
 */
export interface Fault { level: 'fix' | 'check'; topic: string; text: string }
export interface InvoiceCheck { faults: Fault[]; ok: string[]; skipped: string[] }
/** Kinetic: a check that could not be made is said, never taken for a clean one (it was silent on every NVOCC booking until SQL 3524) */
export const CHECK_FAILED = 'Check not made'
export async function checkInvoice(id: string): Promise<InvoiceCheck | null> {
  const { data, error } = await supabase.rpc('invoice_check', { p_invoice: id })
  if (error && isKineticCompany()) return { faults: [{ level: 'check', topic: CHECK_FAILED, text: 'The proforma could not be compared with the booking just now, so nothing was checked. Compare it yourself, or try again.' }], ok: [], skipped: [] }
  return error ? null : (data as InvoiceCheck)
}

export function FaultList({ faults }: { faults: Fault[] }) {
  return (
    <ul className="space-y-1.5" data-testid="invoice-faults">
      {faults.map((f) => (
        <li key={f.text} className="flex gap-2 text-[14px] leading-snug"><AlertTriangle size={16} className={`mt-0.5 shrink-0 ${f.level === 'fix' ? 'text-danger' : 'text-warning'}`} aria-hidden="true" />
          <span className="min-w-0 break-words text-text"><b className={`font-semibold ${f.level === 'fix' ? 'text-danger' : ''}`}>{f.topic}.</b> {f.text}</span></li>
      ))}
    </ul>
  )
}
const Rest = ({ c }: { c: InvoiceCheck }) => <div className="space-y-0.5 text-[13px] text-text-muted">{c.ok.length > 0 && <p>Matches: {c.ok.join(', ')}.</p>}{c.skipped.length > 0 && <p>Not compared: {c.skipped.join('; ')}.</p>}</div>
export { Rest as CheckedRest }

/** On the approval, above the invoice. Open when something is wrong; one quiet line when nothing is. */
export function ApprovalFaults({ invoiceId, stamp }: { invoiceId: string; stamp: string }) {
  const [c, setC] = useState<InvoiceCheck | null>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let live = true
    setC(null)
    void checkInvoice(invoiceId).then((x) => { if (live) { setC(x); setOpen(!!x?.faults.length) } })
    return () => { live = false }
  }, [invoiceId, stamp])
  if (!c) return null
  const n = c.faults.length
  return (
    <section aria-label="Check against the booking" data-testid="approval-faults" className={`border-b border-border px-3 md:px-5 ${n ? 'bg-ers' : ''}`}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-h-11 w-full items-center gap-2 text-left text-[14px]">
        {n ? <AlertTriangle size={17} className="shrink-0 text-danger" aria-hidden="true" /> : <CheckCircle2 size={17} className="shrink-0 text-ok" aria-hidden="true" />}
        <span className={`min-w-0 flex-1 font-semibold ${n ? 'text-danger' : 'text-text'}`}>{n ? `${n} thing${n === 1 ? '' : 's'} to check against the booking` : 'Matches the booking'}</span>
        <ChevronDown size={17} aria-hidden="true" className={`shrink-0 text-text-muted transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div className="max-h-[32vh] space-y-2.5 overflow-y-auto pb-3">{n > 0 && <FaultList faults={c.faults} />}<Rest c={c} /></div>}
    </section>
  )
}
