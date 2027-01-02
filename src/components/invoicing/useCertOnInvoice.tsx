import { useEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate } from '../../lib/dates'
import type { EditorLine } from '../../lib/invoiceCalc'
import { isCertLine } from '../../lib/freightSell'
import { certCharge, type CertCharge } from '../../lib/certCharge'
import type { InvoiceItem } from './ItemSearch'
import { lineFromItem, newKey } from './lineFromItem'

interface Args { on: boolean; ffId: string | null; bookingId: string | null; partyId: string | null; invoiceId: string | null; /** a Local or Additional local invoice */ local: boolean; /** a Local invoice, not an Additional one */ first: boolean; lines: EditorLine[]; setLines: Dispatch<SetStateAction<EditorLine[]>>; zeroGst: boolean; percentDiscount: boolean }

/**
 * A freight certificate made for the booking is charged (siddharth, 30 Dec; SQL 4064). While no other invoice has the charge, a Local invoice gets the line by itself and any other
 * invoice offers it. There is no standard amount: it starts with what this customer paid last time, or empty, and is typed. The database refuses to send a Local invoice without it.
 * At RKS (January change 45, SQL 4094) the freight invoice brings the charge too, whether or not a certificate was made: the first Local invoice to the same customer gets the line by itself.
 */
export function useCertOnInvoice({ on, ffId, bookingId, partyId, invoiceId, local, first, lines, setLines, zeroGst, percentDiscount }: Args) {
  const id = ffId ?? bookingId, [got, setGot] = useState<{ id: string; party: string | null; s: CertCharge; item: InvoiceItem | null } | null>(null)
  const mine = useRef<{ key: string; rate: number } | null>(null) // the line put in by itself, and its amount then
  const put = useRef(false) // once: a line taken off is not put back by itself
  useEffect(() => {
    if (!on || !id) return
    let live = true
    void Promise.all([certCharge({ ffId, bookingId, partyId, invoiceId }), supabase.from('invoice_items').select('id, item_code, name, sac_hsn, gst_rate, default_uom, default_currency, default_rate, applies_to').ilike('name', 'freight certificate%').eq('active', true).limit(1)])
      .then(([s, i]) => { if (live) setGot(s ? { id, party: partyId, s, item: (i.data?.[0] as InvoiceItem | undefined) ?? null } : null) })
    return () => { live = false }
  }, [on, id, ffId, bookingId, partyId, invoiceId])
  const ready = on && got?.id === id && got.party === partyId ? got : null, free = !!ready && !ready.s.on, held = free && (ready.s.made ? local : first && !!ready.s.freight?.must), due = free && (ready.s.made || !!ready.s.freight), last = ready?.s.last ?? null

  const make = (): EditorLine => {
    const cur = last?.currency ?? 'INR'
    return {
      ...(ready?.item ? lineFromItem(ready.item, cur, 'booking') : { key: newKey(), itemId: null, name: 'FREIGHT CERTIFICATE', sac: null, narration: '', uom: 'NOS', discount: 0, gstRate: 18, source: 'booking' as const, validTo: null }),
      qty: 1, currency: cur, exRate: cur === 'INR' ? 1 : 0, rate: last?.rate ?? 0, ...(percentDiscount ? { discountPct: 0 } : {}), ...(zeroGst ? { gstRate: 0 } : {}),
    }
  }
  const add = () => { const l = make(); mine.current = { key: l.key, rate: l.rate }; put.current = true; setLines((ls) => ls.some((x) => isCertLine(x.name)) ? ls : [...ls, l]) }
  useEffect(() => {
    if (!ready) return
    const m = mine.current
    if (m && !held) { // no longer a Local invoice, or charged elsewhere: the line put in by itself goes again, unless its amount was typed
      mine.current = null; put.current = false
      setLines((ls) => ls.some((l) => l.key === m.key && l.rate === m.rate) ? ls.filter((l) => l.key !== m.key) : ls)
    } else if (m) { // another customer: what that one paid, unless an amount was typed
      const n = make(); mine.current = { key: m.key, rate: n.rate }
      if (n.rate !== m.rate) setLines((ls) => ls.map((l) => l.key === m.key && l.rate === m.rate ? { ...l, rate: n.rate, currency: n.currency, exRate: n.exRate } : l))
    } else if (held && !put.current) add()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, held])

  const line = lines.find((l) => isCertLine(l.name))
  const strip: ReactNode = due && (!line || !(line.rate > 0)) ? (
    <p role="status" data-testid="cert-due" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-btn bg-was px-3 py-2 text-[13px] text-wa">
      <span>{line ? 'Type what this customer pays for the freight certificate.' : `${ready?.s.made ? 'A freight certificate was made for this booking' : `The freight invoice of this booking is ${ready?.s.freight?.no ?? 'made'}`} and the freight certificate charge is on no invoice yet.${held ? ' It has to be on this one.' : ''}`}</span>
      {!line && <button type="button" onClick={add} className="min-h-6 font-semibold underline max-md:min-h-10">Add the charge</button>}
    </p>
  ) : null
  return {
    strip,
    note: (l: EditorLine): ReactNode => last && l.key === mine.current?.key && l.rate === last.rate ? <span data-testid="cert-last" className="mt-1 block text-[11px] text-muted">This customer paid this on {last.no}, {fmtDate(last.on)}. Change it if it differs.</span> : null,
  }
}
