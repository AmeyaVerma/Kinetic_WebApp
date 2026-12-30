import { uploadProblem } from '../uploadRules.ts'

/** Checks on what a person types or picks in Fedrex (full test, 28 Dec 2026). Pure. Each returns the words to show, or null when it is fine. */

/** an amount as it is typed: digits, a dot and a minus in front. The minus stays, so that -500 is refused and never becomes 500 */
export const amountText = (v: string) => v.replace(/[^\d.-]/g, '').replace(/(?!^)-/g, '')
/** "26,100" is a number too; blank is null, text is NaN */
export const toNum = (v: string) => (v.trim() === '' ? null : Number(v.replace(/,/g, '').trim()))
export function numProblem(label: string, v: string, whole = false): string | null {
  const n = toNum(v)
  if (n === null) return null
  if (!Number.isFinite(n)) return `${label}: "${v.trim()}" is not a number`
  if (n < 0) return `${label} cannot be below zero`
  return whole && !Number.isInteger(n) ? `${label} must be a whole number` : null
}

const EDI_FILE = /\.(igm|json|edi|txt|csv|xls|xml|dat|csn)$/i // the same list as isCfsEdiUpload
export const fileProblem = (f: File) => { const p = f.size === 0 ? 'The file is empty.' : uploadProblem(f, EDI_FILE.test(f.name)); return p ? `${f.name} was not taken. ${p}` : null }

type Vals = Record<string, unknown>
const text = (v: unknown) => String(v ?? '').trim()
const many = (v: string) => v.split(/[,;/]+/).map((x) => x.trim()).filter(Boolean)
const PARTY: Record<string, (v: string, all: Vals) => string | null> = {
  bank_ifsc: (v) => (/^[A-Z]{4}0[A-Z0-9]{6}$/i.test(v) ? null : 'IFSC has 11 characters: 4 letters, a zero, then 6 letters or digits (HDFC0001234)'),
  bank_account: (v) => (/^\d{6,18}$/.test(v.replace(/[ -]/g, '')) ? null : 'The account number has 6 to 18 digits and nothing else'),
  pan: (v) => (/^[A-Z]{5}\d{4}[A-Z]$/i.test(v) ? null : 'PAN has 10 characters: 5 letters, 4 digits, 1 letter (AABCK1234F)'),
  phone: (v) => (many(v).every((p) => /^[+()\d .-]+$/.test(p) && /^\d{8,15}$/.test(p.replace(/\D/g, ''))) ? null : 'A phone number has 8 to 15 digits. More than one: put a comma between them'),
  email: (v) => (many(v).every((m) => /^[^@\s]+@[^@\s]+\.[^@\s.]{2,}$/.test(m)) ? null : 'That is not a mail address. More than one: put a comma between them'),
  pincode: (v, all) => (/^overseas$/i.test(text(all.gst_treatment)) || /^[1-9]\d{5}$/.test(v.replace(/\s/g, '')) ? null : 'PIN code has 6 digits'),
  tds_pct: (v) => (Number(v) >= 0 && Number(v) <= 30 ? null : 'TDS is between 0 and 30%'),
  payment_terms: (v) => (Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 365 ? null : 'Credit days are a whole number, 0 to 365'),
}
/** what is wrong in a customer's or vendor's details. `was` = as saved: a detail that did not change is not looked at, so an old entry can still be saved */
export function partyProblem(now: Vals, was: Vals = {}): string | null {
  const bad = Object.entries(PARTY).map(([k, f]) => { const v = text(now[k]); return v && v !== text(was[k]) ? f(v, now) : null }).filter(Boolean)
  return bad.length ? `${bad.join('. ')}.` : null
}

/** Two people (or two tabs) on one record: only what I changed is sent. `clash` = I and somebody else changed the same thing since I opened it. */
export function mergeSave(opened: Vals, mine: Vals, now: Vals): { patch: Vals; clash: string[] } {
  const same = (a: unknown, b: unknown) => text(a) === text(b)
  const patch: Vals = {}; const clash: string[] = []
  for (const k of Object.keys(mine)) {
    if (same(mine[k], opened[k])) continue
    if (same(mine[k], now[k])) continue
    patch[k] = mine[k]
    if (!same(now[k], opened[k])) clash.push(k)
  }
  return { patch, clash }
}
