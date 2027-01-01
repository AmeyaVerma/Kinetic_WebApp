import { useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { supabase } from '../../lib/supabaseClient'
import type { EditorLine } from '../../lib/invoiceCalc'
import { isOceanLine, takeSell, type FreightSell, type SellRow } from '../../lib/freightSell'
import type { InvoiceItem } from './ItemSearch'
import { lineFromItem, newKey } from './lineFromItem'

/** The booking's sell for its ocean freight; null when the database does not give it (not a person who makes invoices, or SQL 4052 has not run). */
const loadSell = async (ffId: string | null, bookingId: string | null): Promise<FreightSell | null> => {
  const { data, error } = await supabase.rpc('booking_freight_sell', { p_ff: ffId, p_booking: ffId ? null : bookingId })
  const d = error ? null : (data as FreightSell | null)
  return d && { missing: d.missing ?? null, lines: (d.lines ?? []).map((r) => ({ ...r, qty: Number(r.qty), rate: Number(r.rate) })) }
}
/** The charge the line is billed as: the company's own active Ocean Freight item. */
export const oceanItem = async (kinetic: boolean): Promise<InvoiceItem | null> => {
  const names = kinetic ? ['OCEAN FREIGHT CHARGES', 'OCEAN FREIGHT'] : ['OCEAN FREIGHT', 'OCEAN FREIGHT CHARGES']
  const { data } = await supabase.from('invoice_items').select('id, item_code, name, sac_hsn, gst_rate, default_uom, default_currency, default_rate, applies_to').in('name', names).eq('active', true)
  const all = (data as InvoiceItem[] | null) ?? []
  return names.map((n) => all.find((i) => i.name === n)).find(Boolean) ?? null
}
const lineOf = (r: SellRow, item: InvoiceItem | null): EditorLine => ({
  ...(item ? lineFromItem(item, r.currency, 'booking') : { key: newKey(), itemId: null, name: 'OCEAN FREIGHT', sac: null, narration: '', uom: 'NOS', discount: 0, gstRate: 18, source: 'booking' as const, validTo: null }),
  qty: r.qty, currency: r.currency, exRate: r.currency === 'INR' ? 1 : 0, rate: r.rate, ...(r.type ? { uom: r.type } : {}),
})
/** The lines a new sales invoice of a booking starts with: its ocean freight. None when the sell is not entered. */
/** On a note: the ocean freight stays at the sell, for at most the containers of the booking. Nothing comes in or goes out by itself. */
const noteSell = (ls: EditorLine[], sell: FreightSell): EditorLine[] => {
  if (sell.missing || !sell.lines.length) return ls
  let turned = false
  const out = ls.map((l) => {
    if (!isOceanLine(l.name)) return l
    const r = sell.lines.find((x) => x.currency === l.currency && x.rate === l.rate) ?? sell.lines[0]
    const qty = l.qty > 0 && l.qty <= r.qty ? l.qty : l.qty > r.qty ? r.qty : l.qty
    if (l.currency === r.currency && l.rate === r.rate && l.qty === qty && !l.discount && !l.discountPct) return l
    turned = true
    return { ...l, qty, currency: r.currency, rate: r.rate, exRate: r.currency === 'INR' ? 1 : l.currency === r.currency ? l.exRate : 0, discount: 0, ...(l.discountPct != null ? { discountPct: 0 } : {}) }
  })
  return turned ? out : ls
}
export const sellLines = async (ffId: string | null, bookingId: string | null, kinetic: boolean): Promise<EditorLine[]> => {
  const [sell, item] = await Promise.all([loadSell(ffId, bookingId), oceanItem(kinetic)])
  return (sell?.lines ?? []).map((r) => lineOf(r, item))
}

interface Args { on: boolean; kinetic: boolean; ffId: string | null; bookingId: string | null; /** a credit or debit note */ note?: boolean; /** the invoice is the freight invoice */ freight: boolean; lines: EditorLine[]; setLines: Dispatch<SetStateAction<EditorLine[]>>; zeroGst: boolean }

/** Keeps the ocean freight of a proforma on the booking's sell while it is open, and says so on the line. The database refuses anything else (SQL 4052). */
export function useFreightOnInvoice({ on: may, note = false, kinetic, ffId, bookingId, freight, lines, setLines, zeroGst }: Args) {
  const id = ffId ?? bookingId
  const [got, setGot] = useState<{ id: string; sell: FreightSell; item: InvoiceItem | null } | null>(null)
  useEffect(() => {
    if (!may || !id) return
    let live = true
    void Promise.all([loadSell(ffId, bookingId), oceanItem(kinetic)]).then(([sell, item]) => { if (live) setGot(sell ? { id, sell, item } : null) })
    return () => { live = false }
  }, [may, id, ffId, bookingId, kinetic])
  const ready = may && got && got.id === id ? got : null
  useEffect(() => {
    if (!ready) return
    setLines((ls) => note ? noteSell(ls, ready.sell) : takeSell(ls, ready.sell, freight, (r) => ({ ...lineOf(r, ready.item), ...(zeroGst ? { gstRate: 0 } : {}) })))
  }, [ready, note, freight, lines, setLines, zeroGst])
  const held = (l: EditorLine) => !!ready && isOceanLine(l.name)
  const rowOf = (l: EditorLine) => ready?.sell.lines.find((r) => r.currency === l.currency && r.rate === l.rate)
  const upto = (l: EditorLine) => held(l) && (note || rowOf(l)?.upto) && (rowOf(l)?.qty ?? 0) > 1 ? rowOf(l)!.qty : 0
  const missing = ready?.sell.missing && (freight || lines.some((l) => isOceanLine(l.name))) ? ready.sell.missing : null
  const strip: ReactNode = missing ? <p role="alert" data-testid="sell-missing" className="rounded-btn bg-was px-3 py-2 text-[13px] text-wa">{missing}</p> : null
  return {
    /** a note: the booking's ocean freight, to bring in from the sell */ bring: note && ready && !ready.sell.missing ? ready.sell.lines.map((r) => ({ ...lineOf(r, ready.item), ...(zeroGst ? { gstRate: 0 } : {}) })) : null,
    on: !!ready, strip, held,
    /** the quantity too is the booking's, except where part of the containers may be billed */
    fixedQty: (l: EditorLine) => held(l) && !upto(l),
    /** on the freight invoice the line cannot be taken off */
    keeps: (l: EditorLine) => held(l) && freight && !ready?.sell.missing,
    note: (l: EditorLine): ReactNode => held(l) && !ready?.sell.missing ? <span data-testid="from-sell" className="mt-1 block text-[11px] text-muted">{upto(l) ? `Sell on the booking, up to ${upto(l)} containers` : 'Sell on the booking'}</span> : null,
  }
}
