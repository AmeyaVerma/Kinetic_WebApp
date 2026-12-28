import { supabase } from './supabaseClient'
import { readAmount } from './localCharges'

/**
 * Terminal tariff, Kinetic (Siddharth, 28 Dec; SQL 4024): what we pay each terminal, 20' and 40'. Admins change it, Accounts see it, nobody else: the database refuses the rest.
 * The lines below hold no database, so the test uses them as they are.
 */
export interface TtCharge { name: string; part: 'charge' | 'thc'; cur: string; a20: number | null; a40: number | null; /** one amount and not one per size: 'per move', 'per case' */ one?: string }
export interface TtDay { d: string; a20: number | null; a40: number | null }
export interface TtStorage { title: string; cur: string; days: TtDay[] }
export interface Terminal {
  id: string; code: string; name: string; place: string; from: string; next: string | null; dates: string[]; charges: TtCharge[]; storage: TtStorage[]; note: string | null; by: string | null; at: string
}
export interface TtSave { opened?: string | null; code: string; name: string; place: string; from: string; charges: TtCharge[]; storage: TtStorage[]; note: string | null }
export interface TtPast { id: string; from: string; by: string | null; at: string; replaced: boolean; charges: TtCharge[]; storage: TtStorage[]; note: string | null }

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(error.message)
  return data as T
}
export const loadTerminals = (date?: string | null) => call<{ can_edit: boolean; terminals: Terminal[] }>('kl_tt_list', { p_date: date || null })
export const saveTerminal = (p: TtSave) => call<string>('kl_tt_save', { p })
export const loadTerminalHistory = (code: string) => call<TtPast[]>('kl_tt_history', { p_code: code })

/** ₹7,000.25, $120.50, $0.0042. Empty = not in the tariff. */
export function ttMoney(cur: string, n: number | null | undefined): string {
  if (n == null) return ''
  const t = Number(n).toLocaleString(cur === 'INR' ? 'en-IN' : 'en-US', { minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2, maximumFractionDigits: 4 })
  return cur === 'INR' ? `₹${t}` : cur === 'USD' ? `$${t}` : `${cur} ${t}`
}
/** a storage amount: 0 is a free day */
export const ttDay = (cur: string, n: number | null | undefined) => (n === 0 ? 'Free' : ttMoney(cur, n))
/** the currencies of a part, for its heading: one = said once, two = on every amount anyway */
export const ttCurs = (l: { cur: string }[]) => [...new Set(l.map((x) => x.cur))].map((c) => (c === 'INR' ? 'INR' : c)).join(' and ')

// ── typing ──
export interface TtDraftRow { key: string; name: string; part: 'charge' | 'thc'; cur: string; a20: string; a40: string; one?: string }
export interface TtDraftDay { key: string; d: string; a20: string; a40: string }
export interface TtDraftBlock { key: string; title: string; cur: string; days: TtDraftDay[] }
const s = (n: number | null) => (n == null ? '' : String(n))
let k = 0
export const newKey = () => `t${++k}`
export const draftOf = (t: { charges: TtCharge[]; storage: TtStorage[] }): { rows: TtDraftRow[]; blocks: TtDraftBlock[] } => ({
  rows: t.charges.map((c) => ({ key: newKey(), name: c.name, part: c.part, cur: c.cur, a20: s(c.a20), a40: s(c.a40), ...(c.one ? { one: c.one } : {}) })),
  blocks: t.storage.map((b) => ({ key: newKey(), title: b.title, cur: b.cur, days: b.days.map((d) => ({ key: newKey(), d: d.d, a20: d.a20 === 0 ? 'Free' : s(d.a20), a40: d.a40 === 0 ? 'Free' : s(d.a40) })) })),
})
/** What was typed, as it is saved; or the words that say what is wrong. Four decimals stay (berth hire), "free" is 0 in the storage. A row with neither a name nor an amount is left out. */
export function readDraft(rows: TtDraftRow[], blocks: TtDraftBlock[]): { charges: TtCharge[]; storage: TtStorage[] } | { bad: string } {
  let bad = ''
  const amt = (t: string, what: string, free = false): number | null => {
    const x = t.trim()
    if (!x) return null
    if (free && /^free$/i.test(x)) return 0
    const plain = x.replace(/[₹$,\s]/g, '')
    const v = /^\d+\.\d{3,4}$/.test(plain) ? Number(plain) : readAmount(x.replace(/\$/g, ''))
    if (v === null || v === '') { bad ||= `${what}: "${t}" is not an amount.`; return null }
    return v
  }
  const charges: TtCharge[] = []
  for (const r of rows) {
    const name = r.name.trim()
    if (!name && !r.a20.trim() && !r.a40.trim()) continue
    if (!name) return { bad: 'A charge has an amount but no name.' }
    charges.push({ name, part: r.part, cur: r.cur, a20: amt(r.a20, name), a40: r.one ? null : amt(r.a40, name), ...(r.one ? { one: r.one } : {}) })
  }
  const storage: TtStorage[] = []
  for (const b of blocks) {
    const title = b.title.trim(), days = b.days.filter((d) => d.d.trim() || d.a20.trim() || d.a40.trim())
    if (!title && !days.length) continue
    if (!title) return { bad: 'A storage block has no heading.' }
    if (days.some((d) => !d.d.trim())) return { bad: `${title}: a row has an amount but no days.` }
    storage.push({ title, cur: b.cur, days: days.map((d) => ({ d: d.d.trim(), a20: amt(d.a20, `${title}, ${d.d.trim()}`, true), a40: amt(d.a40, `${title}, ${d.d.trim()}`, true) })) })
  }
  return bad ? { bad } : { charges, storage }
}
