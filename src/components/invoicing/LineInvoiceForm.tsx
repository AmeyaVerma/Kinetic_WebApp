import { AlertTriangle } from 'lucide-react'
import { DateInput } from '../ui/DateInput'
import { formNotes, formProblem, type InvoiceForm } from '../../lib/lineInvoiceRead'
import type { LineInvoice } from '../../lib/lineInvoice'

/** The invoice's own details, filled from the file and open to correct (Siddharth, 24 Dec). One look for the upload form and the purchase list. */
const field = 'w-full rounded-input border border-line bg-surface px-2.5 py-1.5 text-[16px] text-heading md:text-[13px]'
export function LineInvoiceForm({ value, onChange, read, warnings = [], vendorHint = 'Vendor' }: { value: InvoiceForm; onChange: (v: InvoiceForm) => void; read?: LineInvoice | null; warnings?: string[]; vendorHint?: string }) {
  const set = (k: keyof InvoiceForm) => (v: string) => onChange({ ...value, [k]: v })
  const text = (k: keyof InvoiceForm, label: string, extra?: { hint?: string; num?: boolean; wide?: boolean }) => (
    <label className={`block min-w-0 ${extra?.wide ? 'max-md:col-span-2' : ''}`}><span className="mb-1 block text-[12px] text-muted">{label}</span>
      <input value={value[k]} onChange={(e) => set(k)(e.target.value)} placeholder={extra?.hint} inputMode={extra?.num ? 'decimal' : undefined} aria-label={label} className={`${field} ${extra?.num ? 'text-right tabular-nums' : ''}`} /></label>
  )
  const wrong = formProblem(value), notes = formNotes(value, read)
  const all = [...warnings, ...(wrong ? [wrong] : [])]
  return (
    <div className="space-y-2.5">
      {all.length > 0 && <ul role="alert" className="space-y-1 rounded-btn bg-ers px-3 py-2 text-[13px] text-er" data-testid="line-invoice-warnings">{all.map((w) => <li key={w} className="flex gap-1.5"><AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden="true" /><span className="min-w-0 break-words">{w}</span></li>)}</ul>}
      {notes.length > 0 && <ul role="status" className="space-y-0.5 text-[13px] text-wa" data-testid="line-invoice-check">{notes.map((w) => <li key={w} className="flex gap-1.5"><AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden="true" /><span className="min-w-0 break-words">{w}</span></li>)}</ul>}
      <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 md:grid-cols-4">
        {text('vendor', 'Vendor', { hint: vendorHint, wide: true })}
        {text('no', 'Invoice no.', { wide: true })}
        <label className="block min-w-0"><span className="mb-1 block text-[12px] text-muted">Invoice date</span><DateInput value={value.date} onChange={set('date')} aria-label="Invoice date" className="w-full" /></label>
        <label className="block min-w-0"><span className="mb-1 block text-[12px] text-muted">Due date</span><DateInput value={value.due} onChange={set('due')} aria-label="Due date" className="w-full" /></label>
        {text('taxable', 'Taxable', { num: true })}
        {text('gst', 'GST', { num: true })}
        {text('total', 'Total', { num: true })}
        <label className="block min-w-0"><span className="mb-1 block text-[12px] text-muted">Currency</span><select value={value.currency} onChange={(e) => set('currency')(e.target.value)} aria-label="Currency" className={field}>{['INR', 'USD', 'EUR'].map((c) => <option key={c}>{c}</option>)}</select></label>
      </div>
      {read && read.charges.length > 0 && (
        <details className="text-[13px]">
          <summary className="cursor-pointer font-medium text-link">{read.charges.length} charge{read.charges.length === 1 ? '' : 's'}{read.boxes.length ? `, ${read.boxes.length} container${read.boxes.length === 1 ? '' : 's'}` : ''}{read.bl ? `, BL ${read.bl}` : ''}</summary>
          <ul className="mt-1.5 divide-y divide-line rounded-btn border border-line px-3">{read.charges.map((c, i) => <li key={`${c.name}${i}`} className="flex flex-wrap justify-between gap-x-4 py-1.5"><span className="min-w-0 break-words text-heading">{c.name}</span><span className="tabular-nums text-muted">{c.qty !== null && c.rate !== null ? `${c.qty} × ${c.cur ?? ''} ${c.rate.toLocaleString('en-IN')}` : ''}{c.inr !== null && <b className="ml-3 font-semibold text-heading">₹{c.inr.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</b>}</span></li>)}</ul>
          {read.boxes.length > 0 && <p className="mt-1.5 break-words text-xs text-muted">{read.boxes.join(', ')}</p>}
        </details>
      )}
    </div>
  )
}
