import { useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { blFeeLeft, isBlFeeLine } from '../../lib/blFee'
import type { EditorLine } from '../../lib/invoiceCalc'
import type { InvoiceItem } from './ItemSearch'
import { lineFromItem, newKey } from './lineFromItem'

interface Args { on: boolean; bookingId: string | null; invoiceId: string | null; lines: EditorLine[]; setLines: Dispatch<SetStateAction<EditorLine[]>>; zeroGst: boolean; percentDiscount: boolean }

/** A corrected House BL of Kinetic is charged USD 250 (SQL 4074). While that is on no other invoice of the booking, the invoice being made offers it; the BL is not issued again before it is charged and paid. */
export function useBlFeeOnInvoice({ on, bookingId, invoiceId, lines, setLines, zeroGst, percentDiscount }: Args): ReactNode {
  const [got, setGot] = useState<{ id: string; left: number; item: InvoiceItem | null } | null>(null)
  useEffect(() => {
    if (!on || !bookingId) return
    let live = true
    void Promise.all([blFeeLeft(bookingId, invoiceId), supabase.from('invoice_items').select('id, item_code, name, sac_hsn, gst_rate, default_uom, default_currency, default_rate, applies_to').ilike('name', 'bl amendment%').eq('active', true).limit(1)])
      .then(([left, i]) => { if (live) setGot({ id: bookingId, left, item: (i.data?.[0] as InvoiceItem | undefined) ?? null }) })
    return () => { live = false }
  }, [on, bookingId, invoiceId])
  if (!on || got?.id !== bookingId || !(got.left > 0) || lines.some((l) => isBlFeeLine(l.name) && l.currency === 'USD' && l.rate > 0)) return null
  const add = () => setLines((ls) => [...ls, {
    ...(got.item ? lineFromItem(got.item, 'USD', 'booking') : { key: newKey(), itemId: null, name: 'BL Amendment Charges', sac: null, narration: '', uom: 'NOS', discount: 0, gstRate: 18, source: 'booking' as const, validTo: null }),
    qty: 1, currency: 'USD', exRate: ls.find((l) => l.currency === 'USD' && l.exRate > 0)?.exRate ?? 0, rate: got.left, ...(percentDiscount ? { discountPct: 0 } : {}), ...(zeroGst ? { gstRate: 0 } : {}),
  }])
  return <p role="status" data-testid="bl-fee-due" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-btn bg-was px-3 py-2 text-[13px] text-wa">
    <span>The House BL was corrected after the customer confirmed it: USD {got.left} BL amendment charges are on no invoice yet.</span>
    <button type="button" onClick={add} className="min-h-6 font-semibold underline max-md:min-h-10">Add the charge</button>
  </p>
}
