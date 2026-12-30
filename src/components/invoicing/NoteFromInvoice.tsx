import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { money, type EditorLine } from '../../lib/invoiceCalc'
import { linesForNote, overCharged, perCharge, type KeptLine, type NoteLine } from '../../lib/noteLines'
import { isOceanLine } from '../../lib/freightSell'
import type { InvoiceRow } from './InvoiceEditor'

/** What a credit or debit note reads from the invoice it is raised against: that invoice, its lines and what is still left to credit. */
export interface NoteSource { inv: InvoiceRow; lines: NoteLine[]; left: number }

export function useNoteSource(id: string | null, noteId: string | null, o: { fx: boolean; pct: boolean }): { src: NoteSource | null; failed: boolean } {
  const [src, setSrc] = useState<NoteSource | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!id) { setSrc(null); return }
    let live = true
    setFailed(false)
    void (async () => {
      const [i, l, n] = await Promise.all([
        supabase.from('invoices').select('*').eq('id', id).maybeSingle(),
        supabase.from('invoice_lines').select('*').eq('invoice_id', id).order('line_no'),
        supabase.from('invoices').select('id, grand_total, status, invoice_lines(particulars, taxable_amount)').eq('against_invoice_id', id).eq('doc_kind', 'Credit Note').not('locked_at', 'is', null).is('deleted_at', null),
      ])
      if (!live) return
      if (i.error || l.error || n.error || !i.data) { setFailed(true); return }
      const inv = i.data as InvoiceRow
      const notes = ((n.data ?? []) as { id: string; grand_total: number | null; status: string | null; invoice_lines: { particulars: string; taxable_amount: number }[] | null }[]).filter((x) => x.id !== noteId && x.status !== 'Cancelled')
      setSrc({ inv, lines: linesForNote((l.data ?? []) as KeptLine[], perCharge(notes.flatMap((x) => x.invoice_lines ?? [])), inv, o),
        left: Math.max(0, Math.round((Number(inv.grand_total ?? 0) - notes.reduce((a, x) => a + Number(x.grand_total ?? 0), 0)) * 100) / 100) })
    })()
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, noteId, o.fx, o.pct])
  return { src, failed }
}

const refOf = (i: InvoiceRow) => i.erp_ref ?? i.invoice_no ?? 'the invoice'

/** The invoice's lines to bring into the note, one by one or all. Nothing comes in by itself: a note locks at once, so a full one must not happen by accident. */
export function NoteFromInvoice({ src: given, failed, credit, sell, note, total, currency, onAdd }: {
  /** siddharth, 30 Dec: ocean freight comes from the booking's sell only, never from the invoice's line; undefined or null: the invoice is not on a booking with a sell */ sell?: EditorLine[] | null
  src: NoteSource | null; failed: boolean; credit: boolean; note: { name: string; taxable: number }[]; total: number; currency: string; onAdd: (l: Omit<EditorLine, 'key'>[]) => void
}) {
  const src = useMemo(() => given && { ...given, lines: given.lines.filter((l) => !isOceanLine(l.name)) }, [given])
  const over = useMemo(() => (src && credit ? overCharged(note, src.lines) : []), [src, credit, note])
  if (failed) return <p role="status" className="rounded-btn border border-line px-3 py-2 text-[13px] text-warning">The lines of the invoice could not be read. Add the items below, or close this and open it again.</p>
  if (!src) return null
  const ref = refOf(src.inv)
  const amber = 'rounded-btn border border-border bg-chip-customs-bg px-3 py-2 text-[13px] font-medium text-warning'
  const start = (l: NoteLine): Omit<EditorLine, 'key'> => { const { charged: _c, credited: _d, ...rest } = l; return rest }
  return (
    <div className="space-y-2" data-testid="note-from-invoice">
      <div className="rounded-card border border-line bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-2">
          <p className="text-[13px] font-semibold text-heading">Lines of {ref}{credit && <span className="ml-3 font-normal text-body" data-testid="note-left">Left to credit: <b className="text-heading">{src.inv.currency} {money(src.left)}</b> with tax</span>}</p>
          {src.lines.length > 0 && <button type="button" data-testid="note-add-all" className="min-h-9 text-[13px] font-semibold text-link hover:underline max-md:min-h-11" onClick={() => onAdd(src.lines.map(start))}>Bring in all lines</button>}
        </div>
        <ul className="max-h-60 divide-y divide-[color:var(--row-line)] overflow-y-auto border-t border-line">
          {src.lines.map((l, i) => (
            <li key={i} className="flex flex-wrap items-center justify-between gap-x-4 px-3 py-1.5 text-[13px]">
              <span className="min-w-0 flex-1 basis-40 break-words text-heading">{l.name}</span>
              <span className="whitespace-nowrap tabular-nums text-body">{src.inv.currency} {money(l.charged)} before tax{l.credited > 0.005 ? `, ${money(l.credited)} credited` : ''}</span>
              <button type="button" aria-label={`Bring in ${l.name}`} className="min-h-8 font-semibold text-link hover:underline max-md:min-h-11" onClick={() => onAdd([start(l)])}>Bring in</button>
            </li>
          ))}
          {(sell ?? []).map((l) => (
            <li key={l.key} data-testid="note-ocean-sell" className="flex flex-wrap items-center justify-between gap-x-4 px-3 py-1.5 text-[13px]">
              <span className="min-w-0 flex-1 basis-40 break-words text-heading">{l.name} <span className="text-muted">from the sell on the booking</span></span>
              <span className="whitespace-nowrap tabular-nums text-body">{l.qty} x {l.currency} {money(l.rate)}</span>
              <button type="button" aria-label={`Bring in ${l.name} from the sell`} className="min-h-8 font-semibold text-link hover:underline max-md:min-h-11" onClick={() => { const { key: _k, ...rest } = l; onAdd([rest]) }}>Bring in</button>
            </li>
          ))}
          {!sell?.length && given?.lines.some((l) => isOceanLine(l.name)) && <li className="px-3 py-2 text-[13px] text-muted">Ocean freight comes from the sell an Admin enters on the booking.</li>}
          {src.lines.length === 0 && !sell?.length && <li className="px-3 py-2 text-[13px] text-muted">This invoice has no lines kept here. Add the items below.</li>}
        </ul>
      </div>
      {credit && total > src.left + 0.005 && <p role="status" data-testid="note-over-invoice" className={amber}>This note is {currency} {money(total)}. Only {src.inv.currency} {money(src.left)} is left to credit on {ref}, so it cannot be created.</p>}
      {over.map((o) => <p key={o.name} role="status" data-testid="note-over-line" className={amber}>{o.name}: {currency} {money(o.taxable)} before tax is more than the {src.inv.currency} {money(o.left)} left of this charge on {ref}. Check it is right.</p>)}
    </div>
  )
}
