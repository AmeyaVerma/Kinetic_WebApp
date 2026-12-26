/**
 * What changed in a proforma since it was last sent for approval (audit F123, SQL 3313). Each round keeps what the invoice said; this compares two of them
 * and gives short lines, old value and new value, for the approvers.
 */
export interface SnapLine { name: string | null; narration?: string | null; sac?: string | null; qty: number | null; uom?: string | null; rate: number | null; currency: string | null; ex: number | null; disc: number | null; gst: number | null; total: number | null }
export interface InvoiceSnap { party: string | null; gstin: string | null; address?: string | null; date: string | null; due: string | null; currency: string | null; pos: string | null; tax: string | null; subtotal: number | null; tax_total: number | null; total: number | null; notes: string | null; lines: SnapLine[] }
export interface Change { what: string; was: string | null; now: string | null }

const text = (v: unknown): string | null => { const s = String(v ?? '').trim(); return s || null }
const figure = (v: unknown): string | null => (v == null || v === '' ? null : Number(v).toLocaleString('en-IN', { maximumFractionDigits: 4 }))
const day = (v: string | null): string | null => (v && /^\d{4}-\d\d-\d\d/.test(v) ? v.slice(0, 10).split('-').reverse().join('/') : text(v))
const TAX: Record<string, string> = { IGST: 'IGST', CGST_SGST: 'CGST and SGST', ZERO_RATED_LUT: 'No GST (export)' }
const same = (a: unknown, b: unknown) => (text(a) ?? '') === (text(b) ?? '')
const sameNo = (a: unknown, b: unknown) => Math.abs(Number(a ?? 0) - Number(b ?? 0)) < 0.00005
const key = (l: SnapLine) => String(l.name ?? '').trim().toUpperCase().replace(/\s+/g, ' ')
const lineText = (l: SnapLine) => `${figure(l.qty) ?? 0} × ${l.currency ?? 'INR'} ${figure(l.rate) ?? 0}`

export function invoiceChanges(was: InvoiceSnap | null | undefined, now: InvoiceSnap | null | undefined): Change[] {
  if (!was || !now) return []
  const out: Change[] = []
  const put = (what: string, a: string | null, b: string | null) => out.push({ what, was: a, now: b })
  if (!same(was.party, now.party)) put('Customer', text(was.party), text(now.party))
  if (!same(was.gstin, now.gstin)) put('GSTIN', text(was.gstin), text(now.gstin))
  if (!same(was.address, now.address)) put('Address', text(was.address), text(now.address))
  if (!same(was.date, now.date)) put('Invoice date', day(was.date), day(now.date))
  if (!same(was.due, now.due)) put('Due date', day(was.due), day(now.due))
  if (!same(was.currency, now.currency)) put('Currency', text(was.currency), text(now.currency))
  if (!same(was.pos, now.pos)) put('Place of supply', text(was.pos), text(now.pos))
  if (!same(was.tax, now.tax)) put('Tax', TAX[was.tax ?? ''] ?? text(was.tax), TAX[now.tax ?? ''] ?? text(now.tax))

  // a line is the same charge by name; two lines with one name pair up in the order they stand
  const left = [...now.lines]
  for (const a of was.lines) {
    const i = left.findIndex((b) => key(b) === key(a))
    const name = text(a.name) ?? 'Item'
    if (i < 0) { put(name, lineText(a), null); continue }
    const [b] = left.splice(i, 1)
    if (!sameNo(a.qty, b.qty)) put(`${name}, quantity`, figure(a.qty), figure(b.qty))
    if (!sameNo(a.rate, b.rate) || !same(a.currency, b.currency)) put(`${name}, rate`, `${a.currency ?? ''} ${figure(a.rate) ?? 0}`.trim(), `${b.currency ?? ''} ${figure(b.rate) ?? 0}`.trim())
    if (!sameNo(a.ex, b.ex)) put(`${name}, exchange rate`, figure(a.ex), figure(b.ex))
    if (!sameNo(a.disc, b.disc)) put(`${name}, discount`, figure(a.disc), figure(b.disc))
    if (!sameNo(a.gst, b.gst)) put(`${name}, GST`, `${figure(a.gst) ?? 0}%`, `${figure(b.gst) ?? 0}%`)
    if (!same(a.sac, b.sac)) put(`${name}, SAC`, text(a.sac), text(b.sac))
    if (!same(a.uom, b.uom)) put(`${name}, unit`, text(a.uom), text(b.uom))
    if (!same(a.narration, b.narration)) put(`${name}, narration`, text(a.narration), text(b.narration))
  }
  for (const b of left) put(text(b.name) ?? 'Item', null, lineText(b))
  if (!sameNo(was.total, now.total)) put('Total', figure(was.total), figure(now.total))
  if (!same(was.notes, now.notes)) put('Notes', text(was.notes), text(now.notes))
  return out
}
