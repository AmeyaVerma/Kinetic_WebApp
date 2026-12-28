import { supabase } from './supabaseClient'
import type { Line } from './blParse'
import { chargeText, readLineInvoice, type LineInvoice } from './lineInvoice'

/** The browser half of the line invoice reader: a PDF's own text, else (ocr) a scan or photo read with OCR. Null when nothing could be read. */
export async function readInvoiceFile(file: Blob, name: string, ocr = true): Promise<LineInvoice | null> {
  const lines = await linesOfFile(file, name, ocr)
  const v = lines ? readLineInvoice(lines) : null
  return v && (v.no || v.total !== null) ? v : null
}
/** The printed lines of a PDF or picture; a scan only when ocr is on. Null when it cannot be read. */
export async function linesOfFile(file: Blob, name: string, ocr = true): Promise<Line[] | null> {
  try {
    const { pdfLines, pdfPages, ocrLines } = await import('./blReader')
    const pdf = file.type.includes('pdf') || /\.pdf$/i.test(name)
    let lines = pdf ? await pdfLines(await file.arrayBuffer()) : []
    if (lines.map((l) => l.text).join('').replace(/\s/g, '').length < 40) {
      if (!ocr) return null
      lines = await ocrLines(pdf ? await pdfPages(await file.arrayBuffer(), 2) : [file])
    }
    return lines
  } catch { return null }
}

/** What the upload form holds, as typed. */
export interface InvoiceForm { vendor: string; no: string; date: string; due: string; currency: string; taxable: string; gst: string; total: string }
export const EMPTY_FORM: InvoiceForm = { vendor: '', no: '', date: '', due: '', currency: 'INR', taxable: '', gst: '', total: '' }
const s = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n))
export const formOf = (v: Partial<Pick<LineInvoice, 'vendor' | 'no' | 'date' | 'due' | 'currency' | 'taxable' | 'gst' | 'total'>>): InvoiceForm =>
  ({ vendor: v.vendor ?? '', no: v.no ?? '', date: v.date ?? '', due: v.due ?? '', currency: v.currency ?? 'INR', taxable: s(v.taxable), gst: s(v.gst), total: s(v.total) })
const amount = (t: string) => { const n = t.replace(/[,\s₹$]/g, ''); return n === '' ? null : Number(n) }
/** What is wrong with the typed amounts, or an empty string. */
export function formProblem(f: InvoiceForm): string {
  const [a, b, c] = [f.taxable, f.gst, f.total].map(amount)
  if ([a, b, c].some((n) => n !== null && (!Number.isFinite(n) || n < 0))) return 'The amounts must be numbers.'
  return ''
}
/** Today in India, as 2026-12-29. */
export const todayIndia = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
const day = (d: string) => d.split('-').reverse().join('/'), lakh = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 })
const tight = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]/g, '')
/** What is odd about the typed details: a figure that differs from what was read from the paper, a sum or a date that cannot be. Only told, a scan can be misread. */
export function formNotes(f: InvoiceForm, read?: LineInvoice | null, today = todayIndia()): string[] {
  const out: string[] = [], says = (typed: string, paper: string) => out.push(`You typed ${typed}; the invoice says ${paper}.`)
  if (read) {
    if (read.no && f.no.trim() && tight(f.no) !== tight(read.no)) says(f.no.trim(), read.no)
    if (read.date && f.date && f.date !== read.date) says(`invoice date ${day(f.date)}`, day(read.date))
    if (read.due && f.due && f.due !== read.due) says(`due date ${day(f.due)}`, day(read.due))
    if (read.currency && f.currency !== read.currency) says(f.currency, read.currency)
    for (const [k, word] of [['taxable', 'taxable'], ['gst', 'GST'], ['total', 'total']] as const) { const n = amount(f[k]), p = read[k]; if (n !== null && p !== null && Number.isFinite(n) && Math.abs(n - p) > 1) says(`${word} ${lakh(n)}`, lakh(p)) }
  }
  if (f.date && f.date > today) out.push(`The invoice date ${day(f.date)} is in the future.`)
  if (f.date && f.due && f.due < f.date) out.push(`The due date ${day(f.due)} is before the invoice date.`)
  if (!formProblem(f) && formDoesNotAddUp(f)) { const [a, b, c] = [f.taxable, f.gst, f.total].map(amount) as number[]; out.push(`${lakh(a)} and GST ${lakh(b)} make ${lakh(a + b)}, not ${lakh(c)}. Check them against the invoice.`) }
  return out
}
export function formDoesNotAddUp(f: InvoiceForm): boolean {
  const [a, b, c] = [f.taxable, f.gst, f.total].map(amount)
  return a !== null && b !== null && c !== null && Math.abs(a + b - c) > 1
}
export const detailsOf = (f: InvoiceForm, read: LineInvoice | null | undefined) => ({
  ...f, vendor: f.vendor.trim(), no: f.no.trim(), taxable: s(amount(f.taxable)), gst: s(amount(f.gst)), total: s(amount(f.total)),
  ...(read ? { bl: read.bl, boxes: read.boxes, charges: read.charges, text: chargeText(read) } : {}),
})
export const saveDetails = (docId: string, f: InvoiceForm, read: LineInvoice | null | undefined, checked: boolean) =>
  supabase.rpc('purchase_doc_details_set', { p_doc: docId, p: detailsOf(f, read), p_checked: checked })

export async function invoiceWarnings(where: { ffId?: string | null; bookingId?: string | null; docId?: string | null }, no: string, read: LineInvoice | null | undefined): Promise<string[]> {
  if (!no.trim() && !read) return []
  const { data, error } = await supabase.rpc('purchase_invoice_check', { p_ff: where.ffId ?? null, p_booking: where.ffId ? null : where.bookingId ?? null, p_no: no.trim() || null, p_bl: read?.bl ?? null, p_boxes: read?.boxes ?? [], p_doc: where.docId ?? null })
  return error ? [] : ((data as string[] | null) ?? [])
}

/** This line's rates against its earlier invoices (Siddharth, 24 Dec, SQL 3090). Never the buy. */
export async function rateWarnings(where: { ffId?: string | null; bookingId?: string | null }, read: LineInvoice, vendor?: string): Promise<string[]> {
  const v = vendor?.trim() || read.vendor
  if (!v || !read.charges.length) return []
  const { data, error } = await supabase.rpc('purchase_rate_check', { p_ff: where.ffId ?? null, p_booking: where.ffId ? null : where.bookingId ?? null, p_vendor: v, p_charges: read.charges })
  return error ? [] : ((data as string[] | null) ?? [])
}

/**
 * F61 (25 Dec): a line invoice uploaded on its Lifecycle step or the Documents tab is read before it is stored: a second copy is stopped, then its
 * number, date and amounts are saved as "not checked", and what does not fit this booking is told. A file that cannot be read is stored as before,
 * and a scan waits for the purchases list, so the upload stays quick. Never the buy: these notes go to whoever uploads.
 */
export async function readAtUpload(ffId: string, file: File): Promise<{ stop?: string; save: (path: string) => Promise<string[]> }> {
  const pdf = file.type.includes('pdf') || /\.pdf$/i.test(file.name), read = pdf ? await readInvoiceFile(file, file.name, false) : null
  const notes = read ? await invoiceWarnings({ ffId }, read.no ?? '', read) : []
  const twice = notes.find((n) => / is already uploaded on /.test(n))
  if (twice && (await onThisBooking(ffId, read?.no ?? ''))) return { stop: `${twice} It was not added again.`, save: async () => [] }
  return { save: async (path) => {
    if (!read) return []
    const { data } = await supabase.rpc('line_invoice_of_file', { p_path: path })
    if (data) await saveDetails(data as string, formOf(read), read, false)
    return [...notes, ...(await rateWarnings({ ffId }, read))]
  } }
}
/** Whether that invoice number already stands on this booking (another booking's is only a warning). */
async function onThisBooking(ffId: string, no: string): Promise<boolean> {
  const tight = (v: string | null | undefined) => (v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  const { data } = await supabase.rpc('purchase_docs_list', { p_ff: ffId, p_booking: null, p_invoice: null, p_all: false })
  return !!tight(no) && ((data as { docs?: { vendor_invoice_no: string | null; file_name: string | null }[] } | null)?.docs ?? []).some((d) => tight(d.vendor_invoice_no) === tight(no) || (tight(no).length >= 8 && tight(d.file_name).includes(tight(no))))
}

/**
 * Line invoices that came in another way (the lifecycle step, the Documents tab) are read when someone who may open them sees the list: once per
 * file, PDF text only, saved as not checked. A file with nothing to read is marked so it is not tried again.
 */
const tried = new Set<string>()
let reading = false
export async function readMissing(docs: { id: string; path: string | null; file_name: string; read?: boolean; may_edit?: boolean }[], done: () => void): Promise<void> {
  if (reading) return
  const todo = docs.filter((d) => d.path && d.read === false && d.may_edit && !tried.has(d.id)).slice(0, 10)
  if (!todo.length) return
  reading = true
  let saved = 0
  try {
    for (const d of todo) {
      tried.add(d.id)
      const { data } = await supabase.storage.from('ff-doc-files').download(d.path!)
      if (!data) continue
      const v = /\.pdf$/i.test(d.file_name) || data.type.includes('pdf') ? await readInvoiceFile(data, d.file_name, false) : null
      const { error } = await saveDetails(d.id, v ? formOf(v) : EMPTY_FORM, v, false)
      if (!error) saved++
    }
  } finally { reading = false }
  if (saved) done()
}
