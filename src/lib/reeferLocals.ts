import { supabase } from './supabaseClient'
import { amt } from './localCharges'

/** Kinetic's local charges sheet for a 40' reefer export from Nhava Sheva (Siddharth, 27 Dec; SQL 4002). To look at and to change; it puts nothing on an invoice by itself. */
export const REEFER_SHEET = 'nsa-export-40rf'
export type SheetPer = '' | 'container' | 'bl'
export interface SheetRow { key: string; name: string; amount: number | null; currency: string; per: SheetPer; main?: boolean; from?: number; to?: number }
export type SheetChanges = Record<string, { amount: number | null; currency: string }>
export interface LocalSheet {
  title: string; rows: SheetRow[]; remarks: string[]; version: number; by: string | null; at: string; can_edit: boolean; can_booking: boolean
  changes: SheetChanges; booking_version: number; booking_by: string | null; booking_at: string | null; history: { version: number; by: string | null; at: string }[]
}
export interface SheetFor { booking?: string; ff?: string; ref: string; boxes: number }
export const PER_WORD: Record<SheetPer, string> = { container: 'per container', bl: 'per BL', '': '' }

const nhava = (p: string | null | undefined) => /nhava\s*sheva|jawaharlal\s*nehru|\bjnpt\b|innsa/i.test(p ?? '')
const reefer40 = (t: string | null | undefined) => /40/.test(t ?? '') && /\d\s*'?\s*(ft)?\s*(hc)?\s*(rf|rh|re)/i.test(t ?? '')
/** How many 40' reefers a booking has, when it is an export from Nhava Sheva; 0 = the sheet is not for it. */
export function reeferBoxes(o: { pol?: string | null; importing?: boolean; type?: string | null; size?: string | null; count?: unknown; types?: { t: string; n: number }[] | null }): number {
  if (o.importing || !nhava(o.pol)) return 0
  const typed = (o.types ?? []).filter((x) => x && x.n > 0)
  if (typed.length) return typed.filter((x) => reefer40(x.t)).reduce((n, x) => n + x.n, 0)
  return reefer40(o.type) || reefer40(`${o.size ?? ''} ${o.type ?? ''}`) ? Math.max(1, parseInt(String(o.count ?? ''), 10) || 0) : 0
}

export const money = (amount: number | null, currency: string) => (amount == null ? 'At actuals' : currency === 'USD' ? `$${amt(amount)}` : `₹${amt(amount)}`)
/** What applies to every booking: containers and one BL. The BL fee goes by the number of containers. */
export function everyBooking(rows: SheetRow[], boxes: number): Record<string, number> {
  const out: Record<string, number> = {}
  for (const r of rows) if (r.main && r.amount != null && !(r.from && boxes < r.from) && !(r.to && boxes > r.to)) out[r.currency] = Math.round(((out[r.currency] ?? 0) + r.amount * (r.per === 'container' ? boxes : 1)) * 100) / 100
  return out
}
export const sumWords = (s: Record<string, number>) => Object.keys(s).sort().map((c) => money(s[c], c)).join(' + ') || 'Nothing set'
export const withChanges = (rows: SheetRow[], ch: SheetChanges): SheetRow[] => rows.map((r) => (ch[r.key] ? { ...r, ...ch[r.key] } : r))

/** An amount as typed: '' = at actuals, undefined = not an amount */
export function typedAmount(t: string): number | null | undefined {
  const s = t.replace(/[,\s₹$]/g, '')
  return s === '' ? null : /^\d{1,9}(\.\d{1,2})?$/.test(s) ? Number(s) : undefined
}
export interface SheetDiff { name: string; was: string; now: string }
const say = (r: SheetRow) => [money(r.amount, r.currency), PER_WORD[r.per]].filter(Boolean).join(' ')
/** What a save changes, in words, for "Are you sure?" */
export function sheetDiff(a: SheetRow[], b: SheetRow[]): SheetDiff[] {
  const was = new Map(a.map((r) => [r.key, r])), now = new Set(b.map((r) => r.key))
  return [...b.flatMap((r) => { const o = was.get(r.key)
    if (!o) return [{ name: r.name, was: 'not in the list', now: say(r) }]
    return say(o) !== say(r) || o.name !== r.name ? [{ name: o.name, was: say(o), now: o.name !== r.name ? `${r.name}, ${say(r)}` : say(r) }] : [] }),
  ...a.filter((r) => !now.has(r.key)).map((r) => ({ name: r.name, was: say(r), now: 'taken out' }))]
}

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(error.message)
  return data as T
}
export const loadLocals = (f?: SheetFor) => call<LocalSheet | null>('lc_sheet_get', { p_code: REEFER_SHEET, p_booking: f?.booking ?? null, p_ff: f?.ff ?? null })
export const saveLocals = (rows: SheetRow[], remarks: string[], version: number) => call<number>('lc_sheet_save', { p_code: REEFER_SHEET, p_rows: rows, p_remarks: remarks, p_version: version })
export const saveBookingLocals = (f: SheetFor, changes: SheetChanges, version: number) => call<number>('lc_sheet_booking_save', { p_code: REEFER_SHEET, p_booking: f.booking ?? null, p_ff: f.ff ?? null, p_changes: changes, p_version: version })
