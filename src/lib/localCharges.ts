import { supabase } from './supabaseClient'
import { portShown } from './portDisplay'
import { farOff, LARGE_FIRST_RATE } from './typedChecks'
import type { BookSheet } from './xlsxBook'

/**
 * Local charges (owner, 26 Dec; SQL 3600 to 3602): what the customer pays per port, standard or his own. The rate is always found by the database
 * (one finder for the page, the PDF, the invoice and the check); nothing is worked out here. Selling prices only, never the buy.
 */
export type Dir = 'Export' | 'Import'
export type Per = 'container' | 'bl' | 'shipment'
export const PER: Record<Per, string> = { container: 'Container', bl: 'BL', shipment: 'Shipment' }
export const DIR: Record<Dir, string> = { Export: 'Export, POL', Import: 'Import, POD' }
export interface LcPort { id: string; name: string; code: string | null; country?: string | null; export: number; import: number }
export interface LcType { id: string; name: string }
export interface LcRow {
  charge_id: string; name: string; item_id: string | null; sac: string | null; gst: number; per: Per; currency: string; amount: number | null; amounts: Record<string, number>
  own: boolean; own_types: string[]; own_from: string | null; own_to: string | null; std_amount: number | null; std_currency: string | null; std_amounts: Record<string, number>
  /** the currency per container type: a customer's own INR rate can stand beside a standard one in USD */
  type_cur?: Record<string, string>
}
export interface LcCustomerLine { party_id: string; name: string; charges: string; from: string; to: string | null; later: boolean }
export interface LcAgentLine { agent_id: string; name: string; charges: string; from: string; to: string | null; later: boolean }
/** Whose own rates: a customer's, or an agent's (Kinetic only, SQL 4011). null everywhere = the standard ones. */
export interface LcWho { id: string; name: string; agent?: boolean }
export interface LcSheet {
  port: { id: string; name: string; code: string | null }; dir: Dir; date: string; types: LcType[]; rows: LcRow[]; from: string | null; next: string | null; /** the last day before anything here changes */ until?: string | null
  customers: LcCustomerLine[]; agents?: LcAgentLine[]; stamp: string; last: { by: string | null; at: string } | null; can_edit: boolean
}
export interface LcSaveRow { charge_id?: string | null; item_id?: string | null; name?: string; sac?: string | null; gst?: number; per: Per; currency: string; amount?: number | null; amounts?: Record<string, number>; sort?: number; removed?: boolean }
export interface LcSave { port_id: string; direction: Dir; party_id?: string | null; agent_id?: string | null; valid_from: string; valid_to?: string | null; stamp?: string; rows: LcSaveRow[] }

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(error.message)
  return data as T
}
export const todayIst = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
export const loadPorts = () => call<LcPort[]>('lc_ports_list')
const owner = (who?: LcWho | null) => (who?.agent ? { p_party: null, p_agent: who.id } : { p_party: who?.id ?? null })
export const loadSheet = (port: string, dir: Dir, who?: LcWho | null, date?: string) => call<LcSheet>('lc_sheet', { p_port: port, p_dir: dir, p_date: date ?? null, ...owner(who) })
export const saveRates = (p: LcSave) => call<{ saved: number; next: string | null }>('lc_save', { p })
export const saveMany = (p: LcSave[]) => call<number>('lc_save_many', { p })
/** Kinetic's "Our tariff" (SQL 4024): each port with its standard charges for POL and POD and the agents with rates of their own there. */
export interface LcTariffPort extends LcPort { agents: { id: string; name: string; dir: Dir; charges: number }[] }
export const loadTariffPorts = () => call<LcTariffPort[]>('kl_tariff_ports')
export const setPort = (id: string, on: boolean) => call<null>('lc_port_set', { p_port: id, p_on: on })
export const addUsedPorts = () => call<{ added: string[]; unknown: string[] }>('lc_ports_add_used')
export const editingMark = (port: string, dir: Dir, party: string | null, done = false) => call<string | null>('lc_editing_mark', { p_port: port, p_dir: dir, p_party: party, p_done: done })
export interface LcHistoryRow { id: string; name: string; per: Per; currency: string; amount: number | null; amounts: { type: string; amount: number }[]; removed: boolean; from: string; to: string | null; by: string | null; at: string; replaced: boolean }
export const loadHistory = (port: string, dir: Dir, who: LcWho | null) => call<LcHistoryRow[]>('lc_history', { p_port: port, p_dir: dir, ...owner(who) })
export interface LcCustomer { id: string; name: string; email: string | null; phone: string | null; own: { port_id: string; dir: Dir }[]; used: { port_id: string; dir: Dir; n: number }[] }
export const loadCustomer = (party: string) => call<LcCustomer>('lc_customer', { p_party: party })
export const loadAgent = (agent: string) => call<{ id: string; name: string; own: { port_id: string; dir: Dir }[] }>('lc_agent', { p_agent: agent })
export interface LcAgreementDiff { ref: string; agent: string | null; charge: string; type: string | null; ours: string; theirs: string }
export const loadAgreementDiffs = (port: string, dir: Dir) => call<LcAgreementDiff[]>('lc_agreement_diffs', { p_port: port, p_dir: dir, p_date: null })

/** 'Jawaharlal Nehru (Nhava Sheva)' is Nhava Sheva to everybody here; any other name shows as it is in the master. */
export const portName = (n: string) => { const m = /^Jawaharlal Nehru \((.+)\)$/i.exec(n.trim()); return portShown(m ? m[1] : n) }
export const amt = (n: number | null | undefined) => (n == null ? '' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2 }))
export const withCur = (cur: string, n: number) => (cur === 'INR' ? `₹${amt(n)}` : `${cur} ${amt(n)}`)

export const curOf = (r: LcRow, typeId: string) => r.type_cur?.[typeId] ?? r.currency

/** A charge named "… (only when it applies)" stands in the list but not in the sum of a normal booking (Siddharth's Khor al Fakkan sheet, 28 Dec: bonded movement). */
export const sometimes = (name: string) => /only when (it|this) applies/i.test(name)

/** One container of each type with one BL, per currency: {INR: 15750, USD: 10}. A type with no rate on any container charge gives nothing. */
export function oneBox(rows: LcRow[], typeId: string): Record<string, number> {
  const out: Record<string, number> = {}
  for (const r of rows) {
    if (sometimes(r.name)) continue
    const v = r.per === 'container' ? r.amounts[typeId] : r.amount
    const cur = r.per === 'container' ? curOf(r, typeId) : r.currency
    if (v != null) out[cur] = Math.round(((out[cur] ?? 0) + Number(v)) * 100) / 100
  }
  return out
}
export const curList = (o: Record<string, number>) => Object.entries(o).sort(([a], [b]) => (a === 'INR' ? -1 : b === 'INR' ? 1 : a.localeCompare(b))).map(([c, v]) => (c === 'INR' ? amt(v) : `${c} ${amt(v)}`)).join(' + ')

/** A typed rate: '' = empty, null = not a number. Commas as people write them are fine. */
export function readAmount(s: string): number | '' | null {
  const t = String(s ?? '').replace(/[₹\s]/g, '')
  if (t === '') return ''
  if (!/^\d{1,3}(,\d{2,3})*(\.\d+)?$|^\d+(\.\d+)?$/.test(t)) return null
  return Math.round(Number(t.replace(/,/g, '')) * 100) / 100
}

// ── Excel ──
const HEAD = ['Port', 'Direction', 'Charge', 'Per', 'Currency', 'Per BL or shipment']
export function toBook(sheets: LcSheet[], ports: LcPort[], allTypes: LcType[]): BookSheet[] {
  const used = allTypes.filter((t) => sheets.some((s) => s.types.some((x) => x.id === t.id)))
  const types = used.length ? used : allTypes.filter((t) => ['20GP', '40GP', '40HC', '20RF', '40RF'].includes(t.name))
  const rows: BookSheet['rows'] = []
  for (const s of sheets) for (const r of s.rows) rows.push({ level: 0, cells: [s.port.name, s.dir, r.name, PER[r.per], r.currency, r.per === 'container' ? '' : String(r.amount ?? ''), ...types.map((t) => (r.per === 'container' && r.amounts[t.id] != null ? String(r.amounts[t.id]) : ''))] })
  if (!rows.length) for (const p of ports) rows.push({ level: 0, cells: [p.name, 'Import', '', 'Container', 'INR', '', ...types.map(() => '')] })
  return [{ name: 'Local charges', columns: [...HEAD, ...types.map((t) => t.name)], rows }]
}
export interface ImportChange { port: string; dir: Dir; charge: string; what: string; was: string; now: string; isNew: boolean; /** far from the old rate, or a very large first one */ far: boolean }
export interface ImportRead { changes: ImportChange[]; problems: string[]; same: number; saves: (from: string) => LcSave[] }
/** The file against what stands on the chosen day. An empty cell leaves the rate as it is; nothing is removed by a file. */
export function readBook(books: BookSheet[], ports: LcPort[], allTypes: LcType[], sheets: LcSheet[], currencies: string[], items: { id: string; name: string }[], itemNeeded: boolean): ImportRead {
  const changes: ImportChange[] = []; const problems: string[] = []; let same = 0
  const key = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, '')
  const byScope = new Map<string, { sheet: LcSheet; rows: Map<string, LcSaveRow> }>()
  const seen = new Set<string>()
  const book = books.find((b) => b.columns.some((c) => key(c) === 'CHARGE') && b.columns.some((c) => key(c) === 'PORT'))
  if (!book) return { changes, problems: ['This file has no Port and Charge columns. Download the Excel from here first and fill that one.'], same, saves: () => [] }
  const col = (n: string) => book.columns.findIndex((c) => key(c) === key(n))
  const typeCols = book.columns.map((c, i) => ({ i, c, t: allTypes.find((t) => key(t.name) === key(c)) })).filter((x) => !HEAD.some((h) => key(h) === key(x.c)))
  for (const x of typeCols) if (!x.t && !/^Column \d+$/.test(x.c)) problems.push(`Column "${x.c}" is not a container type on the list. It is left out.`)
  book.rows.forEach((r, ri) => {
    const at = `Row ${ri + 2}`; const cell = (n: string) => (col(n) < 0 ? '' : (r.cells[col(n)] ?? '').trim())
    if (r.cells.every((c) => !c.trim())) return
    const name = cell('Charge').replace(/\s+/g, ' ')
    if (!name) { if (typeCols.some((x) => r.cells[x.i]?.trim()) || cell('Per BL or shipment')) problems.push(`${at}: the charge is empty. Left out.`); return }
    const port = ports.find((p) => key(p.name) === key(cell('Port')) || (p.code && key(p.code) === key(cell('Port'))) || key(portName(p.name)) === key(cell('Port')))
    if (!port) { problems.push(`${at}: ${cell('Port') || 'no port'} is not one of the ports we serve. Left out.`); return }
    const dir: Dir | null = /^exp/i.test(cell('Direction')) ? 'Export' : /^imp/i.test(cell('Direction')) ? 'Import' : null
    if (!dir) { problems.push(`${at}: write Export or Import. Left out.`); return }
    const cur = (cell('Currency') || 'INR').toUpperCase()
    if (!currencies.includes(cur)) { problems.push(`${at}: ${cur} is not switched on for this company. Left out.`); return }
    const p = cell('Per').toLowerCase(); const per: Per | null = !p || p.startsWith('cont') ? 'container' : p.startsWith('bl') || p === 'b/l' ? 'bl' : p.startsWith('ship') ? 'shipment' : null
    if (!per) { problems.push(`${at}: Per is Container, BL or Shipment. Left out.`); return }
    const sheet = sheets.find((s) => s.port.id === port.id && s.dir === dir)
    if (!sheet) return
    const scope = `${port.id}/${dir}`; const id = `${scope}/${key(name)}`
    if (seen.has(id)) { problems.push(`${at}: ${name} is in the file twice for ${portName(port.name)}, ${dir.toLowerCase()}. The second one is left out.`); return }
    seen.add(id)
    const old = sheet.rows.find((x) => key(x.name) === key(name)); const item = items.find((x) => key(x.name) === key(name))
    if (!old && itemNeeded && !item) { problems.push(`${at}: ${name} is not in the Invoice items list. Left out.`); return }
    const amounts: Record<string, number> = { ...(old?.per === per && old.currency === cur ? old.amounts : {}) }; let amount = old?.per === per && old.currency === cur ? old.amount : null
    const mine: ImportChange[] = []
    const put = (what: string, was: number | null | undefined, raw: string, set: (n: number) => void) => {
      const v = readAmount(raw)
      if (v === '') return
      if (v === null || v === 0) { problems.push(`${at}: ${name} ${what}: "${raw}" is not a rate. Left out.`); return }
      const wasText = was == null ? '' : `${old && old.currency !== 'INR' ? `${old.currency} ` : ''}${amt(was)}`
      if (was != null && Number(was) === v && old?.currency === cur && old.per === per) { same++; return }
      set(v); mine.push({ port: portName(port.name), dir, charge: old?.name ?? item?.name ?? name, what, was: wasText, now: `${cur !== 'INR' ? `${cur} ` : ''}${amt(v)}`, isNew: !old, far: was && cur === (old?.currency ?? cur) ? farOff(was, v) : v >= LARGE_FIRST_RATE })
    }
    if (per === 'container') for (const x of typeCols) { if (x.t) { const t = x.t; put(t.name, old?.per === 'container' ? old.amounts[t.id] : null, r.cells[x.i] ?? '', (n) => { amounts[t.id] = n }) } }
    else put(`per ${PER[per]}`, old && old.per !== 'container' ? old.amount : null, cell('Per BL or shipment'), (n) => { amount = n })
    if (!mine.length) return
    // another currency or another "per": what the file leaves empty cannot stay as it was, so the row is not guessed
    if (old && (old.currency !== cur || old.per !== per)) {
      const gone = old.per === 'container' && per === 'container' ? allTypes.filter((t) => old.amounts[t.id] != null && amounts[t.id] == null).map((t) => t.name) : []
      if (gone.length) { problems.push(`${at}: ${name} changes to ${cur}, but ${gone.join(', ')} ${gone.length === 1 ? 'is' : 'are'} empty. Fill every container type. Left out.`); return }
    }
    changes.push(...mine)
    const box = byScope.get(scope) ?? { sheet, rows: new Map<string, LcSaveRow>() }
    box.rows.set(id, { charge_id: old?.charge_id ?? null, item_id: item?.id ?? null, name: old?.name ?? name, per, currency: cur, ...(per === 'container' ? { amounts } : { amount }) })
    byScope.set(scope, box)
  })
  return { changes, problems, same, saves: (from) => [...byScope.values()].map((b) => ({ port_id: b.sheet.port.id, direction: b.sheet.dir, valid_from: from, stamp: b.sheet.stamp, rows: [...b.rows.values()] })) }
}

/** One row as it stands in the boxes. */
export interface LcTyped { per: Per; currency: string; gst: string; sac: string; amount: string; amounts: Record<string, string> }
const box = (v: string | undefined) => { const n = readAmount(v ?? ''); return n === null ? String(v).trim() : n }
/** Nothing was typed over in this row since it was opened. Such a row is not saved again: it can have another rate from a later or an earlier day (health check, 26 Dec). */
export const sameTyped = (now: LcTyped, opened: LcTyped): boolean => now.per === opened.per && now.currency === opened.currency && now.gst === opened.gst && now.sac === opened.sac
  && (now.per === 'container' ? [...new Set([...Object.keys(now.amounts), ...Object.keys(opened.amounts)])].every((t) => box(now.amounts[t]) === box(opened.amounts[t])) : box(now.amount) === box(opened.amount))
/** A changed row for another day than the one shown: the boxes nobody touched take what stands on that day. null = on that day the charge has another currency or another "per". */
export function onThatDay(now: LcTyped, opened: LcTyped, then: LcRow | undefined, own: boolean): LcTyped | null {
  if (!then || (own && !then.own) || now.per !== opened.per || now.currency !== opened.currency) return now
  if (then.per !== now.per || then.currency !== now.currency) return null
  if (now.per !== 'container') return box(now.amount) === box(opened.amount) ? { ...now, amount: String(then.amount ?? '') } : now
  const amounts = { ...now.amounts }
  for (const t of new Set([...Object.keys(amounts), ...Object.keys(then.amounts)])) if (box(now.amounts[t]) === box(opened.amounts[t])) amounts[t] = !own || then.own_types.includes(t) ? String(then.amounts[t] ?? '') : ''
  return { ...now, amounts }
}

/** The text that goes into WhatsApp or the mail. The PDF is attached by the person. */
export function sendText(company: string, customer: string | null, sheets: LcSheet[], until: string | null, fmt: (d: string) => string): { subject: string; body: string } {
  const where = sheets.map((s) => `${portName(s.port.name)}, ${s.dir.toLowerCase()}`).join('; ')
  return { subject: `Local charges, ${where}`, body: `${customer ? `Dear ${customer},` : 'Dear Sir or Madam,'}\n\nPlease find attached our local charges for ${where}.\n${until ? `Valid until ${fmt(until)}.` : 'Valid until further notice.'} GST extra.\n\nRegards,\n${company}` }
}
/** The last day all these rates stand: the first end date of the customer's own ones, or the day before a rate already saved for later starts. */
export const validUntil = (sheets: LcSheet[]): string | null => sheets.flatMap((s) => [s.until, ...s.rows.map((r) => r.own_to)]).filter((d): d is string => !!d).sort()[0] ?? null
