import { pdfLines } from './blReader'
import { supabase } from './supabaseClient'

/**
 * A13 (10 Dec spec): free document reading. A PDF with a text layer is read with pdf.js; a scan or a photo is read with Tesseract (open source)
 * in the staff member's own browser, so the server pays nothing. It only SUGGESTS what it can match reliably: container numbers (checked with
 * ISO 6346), booking numbers, BL numbers, vessel names from the Vessels master, and dates. Nothing it reads is saved until a person ticks it.
 */
export function iso6346Valid(no: string): boolean {
  const s = no.toUpperCase()
  if (!/^[A-Z]{4}\d{7}$/.test(s)) return false
  const val = (c: string) => { const n = c.charCodeAt(0) - 55; return n + Math.floor((n - 1) / 10) } // A=10, B=12, ... skipping multiples of 11
  let sum = 0
  for (let i = 0; i < 10; i++) { const ch = s[i]; const v = i < 4 ? val(ch) : Number(ch); sum += v * 2 ** i }
  return (sum % 11) % 10 === Number(s[10])
}

export async function readText(file: File, onProgress?: (m: string) => void): Promise<{ text: string; method: 'text layer' | 'OCR' }> {
  const isPdf = file.type.includes('pdf') || /\.pdf$/i.test(file.name)
  if (isPdf) {
    const lines = await pdfLines(await file.arrayBuffer())
    const text = lines.map((l) => l.text).join('\n')
    if (text.replace(/\s/g, '').length >= 40) return { text, method: 'text layer' }
    throw new Error('This PDF is a scan with no text layer. Drop a photo (JPG or PNG) of the page to read it with OCR.')
  }
  if (!/^image\//.test(file.type)) throw new Error('Only PDF, JPG or PNG can be read.')
  onProgress?.('Reading the picture with OCR, this can take a minute…')
  const { createWorker } = await import('tesseract.js')
  const worker = await createWorker('eng')
  try {
    const { data } = await worker.recognize(file)
    return { text: data.text, method: 'OCR' }
  } finally { await worker.terminate() }
}

export interface Suggestions {
  containers: { no: string; valid: boolean }[]
  bookings: string[]
  bls: string[]
  vessels: { id: string; name: string }[]
  dates: string[]
}

export async function suggest(text: string): Promise<Suggestions> {
  const up = text.toUpperCase()
  const containers = [...new Set(up.match(/\b[A-Z]{4}\s?\d{7}\b/g) ?? [])].map((s) => s.replace(/\s/g, '')).filter((v, i, a) => a.indexOf(v) === i).map((no) => ({ no, valid: iso6346Valid(no) }))
  const bookingCands = [...new Set(up.match(/\bRKS[A-Z0-9]{8,}\b/g) ?? [])]
  let bookings: string[] = []
  if (bookingCands.length) { const { data } = await supabase.from('ff_shipments').select('ref').in('ref', bookingCands).is('deleted_at', null); bookings = ((data as { ref: string }[]) ?? []).map((r) => r.ref) }
  const bls = [...new Set([...(up.matchAll(/\b(?:B\/?L|HBL|MBL|BILL OF LADING)\s*(?:NO\.?|NUMBER|#)?\s*[:\-]?\s*([A-Z0-9]{8,20})\b/g))].map((m) => m[1]))].filter((x) => /\d/.test(x))
  const { data: vs } = await supabase.from('vessels').select('id, name').limit(5000)
  const vessels = ((vs as { id: string; name: string }[]) ?? []).filter((v) => v.name && v.name.length >= 5 && up.includes(v.name.toUpperCase())).slice(0, 5)
  const dates = [...new Set(up.match(/\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b|\b\d{1,2}[ -](?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*[ -,]*\d{2,4}\b/g) ?? [])].slice(0, 8)
  return { containers, bookings, bls, vessels, dates }
}
