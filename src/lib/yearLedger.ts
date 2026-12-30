/**
 * kr/110 (Siddharth, 30 Dec): at the end of the financial year every customer is asked for their ledger of us, and it is set beside ours.
 * This file reads their ledger (the rows of an Excel, CSV or PDF) and pairs its lines with our invoices, notes, payments and TDS. No database and no React, so a test can load it.
 */
export interface TheirLine { date: string; text: string; ref: string; debit: number; credit: number }
export interface TheirLedger { lines: TheirLine[]; /** debit less credit, in their own books */ opening: number; closing: number; /** what their file prints as the closing balance, without its side */ printed: number | null; /** closing balance the lines do not add up to */ off: boolean }
export interface OurDoc { kind: string; date: string; ref: string; booking?: string | null; amount_inr: number; tds?: number | null; utr?: string | null; id?: string | null; alt_ref?: string | null; zoho_id?: string | null }

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const key = (s?: string | null) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
const daysApart = (a: string, b: string) => Math.abs((Date.parse(a) - Date.parse(b)) / 86400000)
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** A date as people and programs write it in India (day first), or ''. An Excel day number counts too. */
export function anyDate(v: string): string {
  const s = (v ?? '').trim()
  const ok = (y: number, m: number, d: number) => { if (y < 100) y += 2000; const t = new Date(Date.UTC(y, m - 1, d)); return y > 2000 && y < 2100 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : '' }
  if (/^\d{5}(\.\d+)?$/.test(s)) { const n = Number(s); return n > 40000 && n < 60000 ? new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000).toISOString().slice(0, 10) : '' }
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return ok(+m[1], +m[2], +m[3])
  m = s.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4}|\d{2})\b/); if (m) return ok(+m[3], +m[2], +m[1])
  m = s.match(/^(\d{1,2})[-/. ]*([A-Za-z]{3})[a-z]*[-/., ]*(\d{4}|\d{2})\b/); if (m) { const k = MON.indexOf(m[2].toLowerCase()); return k < 0 ? '' : ok(+m[3], k + 1, +m[1]) }
  return ''
}
/** "1,23,456.00 Dr", "(500)", "₹ 12" as a number and its side; null when it is no amount. */
export function anyAmount(v: string): { n: number; side: 'Dr' | 'Cr' | null } | null {
  let s = (v ?? '').replace(/₹|rs\.?|inr/gi, '').replace(/,/g, '').trim()
  const side = /\bcr\.?$/i.test(s) ? 'Cr' as const : /\bdr\.?$/i.test(s) ? 'Dr' as const : null
  s = s.replace(/\s*\b(cr|dr)\.?$/i, '').trim()
  const neg = /^\(.*\)$/.test(s) || s.startsWith('-'); s = s.replace(/[()\-\s]/g, '')
  if (!/^\d+(\.\d+)?$/.test(s)) return null
  return { n: (neg ? -1 : 1) * Number(s), side }
}

type Col = 'date' | 'debit' | 'credit' | 'balance' | 'amount' | 'side' | 'ref' | 'text'
function colOf(h: string): Col {
  const s = h.toLowerCase().replace(/\s+/g, ' ').trim()
  if (!s) return 'text'
  if (/\bdate\b/.test(s) && !/due|value/.test(s)) return 'date'
  if (/^(dr\.? ?\/ ?cr\.?|type \(dr\/cr\))$/.test(s)) return 'side'
  if (/balance/.test(s)) return 'balance'
  if (/^(debit|dr\b)|debit( amount|amt)?\b/.test(s)) return 'debit'
  if (/^(credit|cr\b)|credit( amount|amt)?\b/.test(s)) return 'credit'
  if (/^payments?$/.test(s)) return 'credit'
  if (/^amount/.test(s)) return 'amount'
  if (/(vch|voucher|ref|bill|inv|doc|cheque|chq|utr).*(no|num|#)|reference/.test(s)) return 'ref'
  return 'text'
}
const isOpening = (s: string) => /opening\s*(balance|bal)?|\bb\s*\/\s*f\b|brought\s*forward/i.test(s)
const isClosing = (s: string) => /closing\s*(balance|bal)?|\bc\s*\/\s*[fd]\b|carried\s*(forward|down)|balance\s*due/i.test(s)
const isTotal = (s: string) => /^\W*(grand\s+)?(sub\s*)?totals?\b|current\s+total/i.test(s)

/** The rows of their ledger. Works with Tally, Busy, Zoho and plain Excel ledgers: any table with a date and a debit and credit (or one amount with its side). */
export function readTheirLedger(rows: string[][]): TheirLedger {
  let at = -1, cols: Col[] = []
  for (let i = 0; i < Math.min(rows.length, 60) && at < 0; i++) {
    const c = rows[i].map((x) => colOf(String(x ?? ''))), has = (k: Col) => c.includes(k)
    if (has('date') && ((has('debit') && has('credit')) || (has('amount') && (has('credit') || has('side') || has('balance'))))) { at = i; cols = c }
  }
  if (at < 0) throw new Error('No table with a date, debit and credit column was found in this file.')
  // "Amount" and "Payments" side by side (a Zoho statement): the amount is the debit
  if (!cols.includes('debit') && cols.includes('credit')) cols = cols.map((c) => (c === 'amount' ? 'debit' : c))
  const col = (r: string[], k: Col) => { const i = cols.indexOf(k); return i < 0 ? '' : String(r[i] ?? '').trim() }
  const out: TheirLine[] = []
  let opening = 0, printed: number | null = null, last = '', firstBal: number | null = null
  for (const r of rows.slice(at + 1)) {
    const cells = r.map((c) => String(c ?? '').trim())
    const words = cells.filter((_, i) => (cols[i] ?? 'text') === 'text' && cells[i]).join(' ').replace(/\s+/g, ' ').trim(), ref = col(cells, 'ref')
    const all = `${words} ${ref} ${anyDate(col(cells, 'date')) ? '' : col(cells, 'date')}`.trim()
    let d = anyAmount(col(cells, 'debit'))?.n ?? 0, c = anyAmount(col(cells, 'credit'))?.n ?? 0
    const one = anyAmount(col(cells, 'amount'))
    if (one && !d && !c) { const side = one.side ?? (/^c/i.test(col(cells, 'side')) ? 'Cr' : /^d/i.test(col(cells, 'side')) ? 'Dr' : one.n < 0 ? 'Cr' : 'Dr'); if (side === 'Cr') c = Math.abs(one.n); else d = Math.abs(one.n) }
    if (d < 0) { c -= d; d = 0 } if (c < 0) { d -= c; c = 0 }
    const b = anyAmount(col(cells, 'balance')), bal = b ? (b.side === 'Cr' ? -Math.abs(b.n) : b.n) : null
    if (isOpening(all) && !out.length) { opening = d || c ? r2(d - c) : bal ?? 0; last = anyDate(col(cells, 'date')) || last; continue }
    if (isClosing(all)) { const v = d || c ? Math.abs(d - c) : bal == null ? null : Math.abs(bal); if (v != null) printed = r2(v); continue }
    if (isTotal(all)) continue
    const day = anyDate(col(cells, 'date'))
    if (!d && !c) { if (!day && all && out.length) out[out.length - 1].text = `${out[out.length - 1].text} ${all}`.trim().slice(0, 400); continue }
    if (!day && (!last || !all)) continue // the sum under a table
    last = day || last
    if (firstBal == null && bal != null && !out.length) firstBal = r2(bal - (d - c))
    out.push({ date: last, text: words.slice(0, 400), ref, debit: r2(d), credit: r2(c) })
  }
  if (!out.length) throw new Error('The table in this file has no lines with an amount.')
  const closing = r2(opening + out.reduce((s, x) => s + x.debit - x.credit, 0))
  return { lines: out, opening, closing, printed, off: printed != null && Math.abs(printed - Math.abs(closing)) > 1 }
}

/** A PDF's words as table rows: the heading line gives the columns; an amount goes to the column its right edge stands under, words to the column they start in. */
export function rowsFromWords(words: { page: number; y: number; x: number; end: number; s: string }[]): string[][] {
  const lines: (typeof words)[] = []
  for (const w of [...words].sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x)) {
    const l = lines[lines.length - 1]
    if (l && l[0].page === w.page && Math.abs(l[0].y - w.y) <= 3) l.push(w); else lines.push([w])
  }
  let head: { x: number; end: number; s: string }[] | null = null
  const out: string[][] = []
  for (const l of lines) {
    l.sort((a, b) => a.x - b.x)
    const cells: { x: number; end: number; s: string }[] = []
    for (const w of l) { const p = cells[cells.length - 1]; if (p && w.x - p.end < 4) { p.s += ` ${w.s}`; p.end = w.end } else cells.push({ x: w.x, end: w.end, s: w.s }) }
    const kinds = cells.map((c) => colOf(c.s)), table = kinds.includes('date') && (kinds.includes('debit') || kinds.includes('amount')) && cells.length >= 4
    if (table) { if (!head) { head = cells; out.push(cells.map((c) => c.s)) } continue } // the heading comes again on each page
    if (!head) { out.push(cells.map((c) => c.s)); continue }
    const h = head, row = h.map(() => '')
    for (const c of cells) {
      const money = !!anyAmount(c.s) && !anyDate(c.s)
      let best = 0, far = Infinity
      h.forEach((q, i) => { const k = colOf(q.s), m = k === 'debit' || k === 'credit' || k === 'balance' || k === 'amount'; const d = money ? (m ? Math.min(Math.abs(q.end - c.end), Math.abs(q.x - c.x)) : 60 + Math.abs(q.x - c.x)) : m ? Infinity : c.x >= q.x - 4 ? c.x - q.x : 500 + q.x - c.x; if (d < far) { far = d; best = i } })
      row[best] = `${row[best]} ${c.s}`.trim()
    }
    out.push(row)
  }
  return out
}

export type CheckStatus = 'same' | 'amount' | 'ours' | 'theirs'
export interface CheckRow { date: string; kind: string; ref: string; note: string; /** both from our side: plus = they owe us */ ours: number | null; theirs: number | null; diff: number; status: CheckStatus; todo: string }
export interface LedgerCheck { rows: CheckRow[]; /** their books show us as the supplier (our invoices on their credit side) */ flipped: boolean; ours: { opening: number; closing: number }; theirs: { opening: number; closing: number }; differences: number; matched: number }

interface One { date: string; v: number; kind: 'inv' | 'note' | 'pay' | 'tds' | 'open'; ref: string; keys: string[]; note: string; label: string; used?: boolean }
interface Theirs { date: string; v: number; text: string; k: string; nums: string[]; ref: string; tds: boolean; used?: boolean }
const money = (n: number) => `₹${Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`

/** Our side of the year as single lines: a receipt with TDS is two lines, as customers book it. */
function ourLines(docs: OurDoc[]): One[] {
  const out: One[] = []
  for (const d of docs) {
    const a = Math.abs(Number(d.amount_inr) || 0), t = Math.abs(Number(d.tds) || 0), date = String(d.date).slice(0, 10), bk = d.booking ? `Booking ${d.booking}` : '', keys = [key(d.ref), key(d.alt_ref)].filter((x) => x.length >= 4)
    if (d.kind === 'Sales invoice') out.push({ date, v: a, kind: 'inv', ref: d.ref, keys, note: bk, label: 'Invoice' })
    else if (d.kind === 'Debit note' || d.kind === 'Credit note') out.push({ date, v: d.kind === 'Debit note' ? a : -a, kind: 'note', ref: d.ref, keys, note: bk, label: d.kind })
    else if (d.kind === 'Payment made') out.push({ date, v: a, kind: 'pay', ref: d.ref, keys: [key(d.utr)].filter((x) => x.length >= 5), note: 'Given back', label: 'Refund' })
    else {
      const utr = d.utr && /\d{4}/.test(d.utr) ? d.utr : ''
      if (a - t > 0.004) out.push({ date, v: -r2(a - t), kind: 'pay', ref: d.ref, keys: [key(utr)].filter((x) => x.length >= 5), note: utr ? `UTR ${utr}` : '', label: d.kind === 'Advance received' ? 'Advance' : 'Payment' })
      if (t) out.push({ date, v: -t, kind: 'tds', ref: d.ref, keys: [], note: '', label: 'TDS' })
    }
  }
  return out
}

/** Sets their ledger beside ours for one year. Every line that is not the same says what to do. ourSide: the other ledger is ours too (Zoho), so its sides are never turned. */
export function checkLedger(docs: OurDoc[], opening: { amount: number; date: string | null } | null, their: { lines: TheirLine[]; opening: number }, from: string, to: string, ourSide = false): LedgerCheck {
  const cut = opening?.date ?? null
  const live = docs.filter((d) => d.date && (!cut || d.date > cut) && d.date <= to)
  const signedOf = (d: OurDoc) => (d.kind === 'Sales invoice' || d.kind === 'Debit note' || d.kind === 'Payment made' ? 1 : -1) * Math.abs(Number(d.amount_inr) || 0)
  const openOurs = r2(Number(opening?.amount || 0) + live.filter((d) => d.date < from).reduce((s, d) => s + signedOf(d), 0))
  const ours = ourLines(live.filter((d) => d.date >= from))
  // whose side is which: the side of theirs that holds more of our invoice amounts is where they keep our invoices
  const inv = ours.filter((o) => o.kind === 'inv'), near = (a: number, b: number) => Math.abs(a - b) <= 1
  const hit = (side: 'debit' | 'credit') => inv.reduce((n, o) => { const on = their.lines.filter((l) => l[side] > 0); return n + (on.some((l) => o.keys.some((k) => key(`${l.ref} ${l.text}`).includes(k))) ? 3 : 0) + (on.some((l) => near(l[side], o.v)) ? 1 : 0) }, 0)
  const sum = (side: 'debit' | 'credit') => their.lines.reduce((s, l) => s + l[side], 0)
  const cr = hit('credit'), dr = hit('debit')
  const flipped = ourSide ? false : cr !== dr ? cr > dr : Math.abs(sum('credit') - inv.reduce((s, o) => s + o.v, 0)) <= Math.abs(sum('debit') - inv.reduce((s, o) => s + o.v, 0))
  const f = flipped ? -1 : 1, openTheirs = r2(their.opening * f)
  const lines: Theirs[] = their.lines.map((l) => {
    const t = `${l.ref} ${l.text}`
    return { date: l.date, v: r2((l.debit - l.credit) * f), text: l.text, ref: l.ref, k: key(t), nums: t.match(/\d{3,}/g) ?? [], tds: /\btds\b|tax\s+deducted|194\s?[a-z]/i.test(t) }
  })
  const rows: CheckRow[] = []
  const line = (o: One) => ({ date: o.date, kind: o.label, ref: o.ref, note: o.note })
  const push = (o: One[], t: Theirs[], base: { date: string; kind: string; ref: string; note: string }, say = '') => {
    o.forEach((x) => { x.used = true }); t.forEach((x) => { x.used = true })
    const a = r2(o.reduce((s, x) => s + x.v, 0)), b = r2(t.reduce((s, x) => s + x.v, 0)), diff = r2(b - a), same = Math.abs(diff) <= 1
    rows.push({ ...base, ours: a, theirs: b, diff, status: same ? 'same' : 'amount', todo: same ? '' : say || `They booked ${money(b)}, we have ${money(a)}` })
  }
  const free = (o: One, more: (t: Theirs) => boolean) => lines.filter((t) => !t.used && Math.sign(t.v) === Math.sign(o.v) && more(t)).sort((a, b) => Math.abs(Math.abs(a.v) - Math.abs(o.v)) - Math.abs(Math.abs(b.v) - Math.abs(o.v)) || daysApart(a.date, o.date) - daysApart(b.date, o.date))[0]
  // invoices and notes: by our number, also when they typed only its last digits, then by amount within 45 days
  const tail = (k: string) => k.match(/\d{4,}$/)?.[0] ?? ''
  const docsOnly = ours.filter((o) => o.kind === 'inv' || o.kind === 'note')
  const tdsOf = (ref: string) => ours.filter((o) => o.kind === 'tds' && !o.used && o.ref === ref)
  for (const o of docsOnly) {
    const t = free(o, (x) => !x.tds && o.keys.some((k) => x.k.includes(k) || (!!tail(k) && x.nums.includes(tail(k)) && near(Math.abs(x.v), Math.abs(o.v)))))
    if (!t) continue
    const cutTds = tdsOf(o.ref), net = r2(o.v + cutTds.reduce((s, x) => s + x.v, 0))
    if (cutTds.length && !near(t.v, o.v) && near(t.v, net)) push([o, ...cutTds], [t], { ...line(o), note: [o.note, 'booked net of TDS'].filter(Boolean).join(' · ') })
    else push([o], [t], line(o))
  }
  for (const o of docsOnly) if (!o.used) { const t = free(o, (x) => !x.tds && near(Math.abs(x.v), Math.abs(o.v)) && daysApart(x.date, o.date) <= 45 && !docsOnly.some((q) => q !== o && q.keys.some((k) => x.k.includes(k)))); if (t) push([o], [t], line(o)) }
  // payments: one transfer that settled several invoices is one line in their books
  const pays = ours.filter((o) => o.kind === 'pay' && !o.used), groups = new Map<string, One[]>()
  for (const o of pays) { const k = `${o.keys[0] ?? ''}|${o.date}|${Math.sign(o.v)}`; groups.set(k, [...(groups.get(k) ?? []), o]) }
  const total = (g: One[]) => r2(g.reduce((s, x) => s + x.v, 0))
  const baseOf = (g: One[]) => (g.length === 1 ? { ...line(g[0]), ref: g[0].ref } : { date: g[0].date, kind: g[0].label, ref: `${g.length} invoices`, note: [g[0].note, g.map((x) => x.ref).join(', ')].filter(Boolean).join(' · ') })
  const withTds = (g: One[]) => g.flatMap((x) => ours.filter((o) => o.kind === 'tds' && !o.used && o.ref === x.ref && o.date === x.date))
  const all = [...groups.values()]
  for (const g of all) { const t = g[0].keys.length ? free({ ...g[0], v: total(g) }, (x) => g[0].keys.some((k) => x.k.includes(k))) : undefined; if (!t) continue; const w = withTds(g); if (w.length && !near(t.v, total(g)) && near(t.v, r2(total(g) + total(w)))) push([...g, ...w], [t], { ...baseOf(g), note: [baseOf(g).note, 'with TDS'].filter(Boolean).join(' · ') }); else push(g, [t], baseOf(g)) }
  for (const g of all) if (!g[0].used) { const t = free({ ...g[0], v: total(g) }, (x) => !x.tds && near(x.v, total(g)) && daysApart(x.date, g[0].date) <= 15); if (t) push(g, [t], baseOf(g)) }
  for (const g of all) if (!g[0].used) { const w = withTds(g), v = r2(total(g) + total(w)); const t = w.length ? free({ ...g[0], v }, (x) => !x.tds && near(x.v, v) && daysApart(x.date, g[0].date) <= 15) : undefined; if (t) push([...g, ...w], [t], { ...baseOf(g), note: [baseOf(g).note, 'with TDS'].filter(Boolean).join(' · ') }) }
  for (const o of pays) if (!o.used) { const t = free(o, (x) => !x.tds && near(x.v, o.v) && daysApart(x.date, o.date) <= 15); if (t) push([o], [t], line(o)) }
  // TDS: line by line, then as one sum (many customers book it once a quarter)
  const tds = ours.filter((o) => o.kind === 'tds' && !o.used)
  for (const o of tds) { const t = free(o, (x) => x.tds && near(x.v, o.v)); if (t) push([o], [t], line(o)) }
  const oT = tds.filter((o) => !o.used), tT = lines.filter((t) => t.tds && !t.used && t.v < 0)
  if (oT.length && tT.length) push(oT, tT, { date: tT[tT.length - 1].date, kind: 'TDS', ref: `${oT.length} here, ${tT.length} there`, note: 'All other TDS of the year together' }, `They deducted ${money(tT.reduce((s, x) => s + x.v, 0))}, we have ${money(total(oT))}: check their Form 26AS entry`)
  for (const o of ours) if (!o.used) rows.push({ ...line(o), ours: o.v, theirs: null, diff: r2(-o.v), status: 'ours', todo: o.kind === 'inv' ? 'Not in their books: send them this invoice' : o.kind === 'note' ? `Not in their books: send them this ${o.label.toLowerCase()}` : o.kind === 'tds' ? 'They have not booked this TDS' : 'They have not booked this payment' })
  for (const t of lines) if (!t.used) rows.push({ date: t.date, kind: t.tds ? 'TDS' : t.v > 0 ? 'Invoice' : 'Payment', ref: t.ref || t.text.slice(0, 40), note: t.ref ? t.text.slice(0, 120) : '', ours: null, theirs: t.v, diff: t.v, status: 'theirs', todo: t.tds ? 'They deducted TDS that is not entered here' : t.v > 0 ? 'Not an invoice of ours: ask them for a copy' : 'Not received here: ask for the UTR and look in the bank' })
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref))
  if (Math.abs(openOurs) > 0.004 || Math.abs(openTheirs) > 0.004) { const diff = r2(openTheirs - openOurs), same = Math.abs(diff) <= 1; rows.unshift({ date: from, kind: 'Opening balance', ref: 'Opening balance', note: '', ours: openOurs, theirs: openTheirs, diff, status: same ? 'same' : 'amount', todo: same ? '' : 'The year before did not end the same: ask them for that ledger too' }) }
  const end = (o: number, side: 'ours' | 'theirs') => r2(o + rows.filter((r) => r.kind !== 'Opening balance').reduce((s, r) => s + (r[side] ?? 0), 0))
  const matched = rows.filter((r) => r.status === 'same').length
  return { rows, flipped, ours: { opening: openOurs, closing: end(openOurs, 'ours') }, theirs: { opening: openTheirs, closing: end(openTheirs, 'theirs') }, differences: rows.length - matched, matched }
}

const DR = new Set(['Sales invoice', 'Debit note', 'Payment made']), CUST = new Set(['Sales invoice', 'Debit note', 'Credit note', 'Receipt', 'Advance received'])
/** The same year in Zoho Books beside ours, with the same pairing: one transfer for several invoices is one payment there. Purchase bills are left out on both sides. */
export function checkZoho(docs: OurDoc[], opening: { amount: number; date: string | null } | null, zoho: (OurDoc & { note?: string | null })[], from: string, to: string): LedgerCheck {
  const cut = opening?.date ?? null, z = zoho.filter((d) => CUST.has(d.kind) && d.date && (!cut || d.date.slice(0, 10) > cut) && d.date.slice(0, 10) <= to)
  const v = (d: OurDoc) => (DR.has(d.kind) ? 1 : -1) * Math.abs(Number(d.amount_inr) || 0)
  const open = r2(Number(opening?.amount || 0) + z.filter((d) => d.date < from).reduce((s, d) => s + v(d), 0))
  const c = checkLedger(docs.filter((d) => CUST.has(d.kind)), opening, { opening: open, lines: z.filter((d) => d.date.slice(0, 10) >= from).map((d) => ({ date: d.date.slice(0, 10), ref: d.ref, text: [d.alt_ref, d.utr && /\d{4}/.test(d.utr) ? d.utr : ''].filter(Boolean).join(' '), debit: DR.has(d.kind) ? Math.abs(d.amount_inr) : 0, credit: DR.has(d.kind) ? 0 : Math.abs(d.amount_inr) })) }, from, to, true)
  return { ...c, rows: c.rows.map((r) => ({ ...r, todo: r.status === 'same' ? '' : r.kind === 'Opening balance' ? 'The year before did not end the same in Zoho' : r.status === 'ours' ? 'Not in Zoho: enter it there' : r.status === 'theirs' ? 'Only in Zoho: not entered here' : `Zoho has ${money(r.theirs ?? 0)}, we have ${money(r.ours ?? 0)}` })) }
}

/** "2026-27" from "2627" */
export const fyLabel = (fy: string) => `20${fy.slice(0, 2)}-${fy.slice(2)}`
/** What the customer is asked, the same words for mail and WhatsApp. */
export function askWords(company: string, fy: string, name?: string): { subject: string; body: string } {
  const y = fyLabel(fy)
  return { subject: `Ledger for the financial year ${y}: ${company}`, body: `Dear Sir or Madam,\n\nPlease send us the ledger of ${company} in ${name ? `the books of ${name}` : 'your books'} for the financial year ${y} (1 April 20${fy.slice(0, 2)} to 31 March 20${fy.slice(2)}), in Excel or PDF, with invoice numbers, payments and TDS.\n\nWe need it to match our accounts with yours before the year is closed.\n\nThank you,\n${company}` }
}
/** A phone number for WhatsApp: digits with the country code; '' when it cannot be one. */
export function waNumber(phone: string | null | undefined): string {
  const d = (phone ?? '').split(/[,/;]/)[0].replace(/\D/g, '').replace(/^0+/, '')
  return d.length === 10 ? `91${d}` : d.length >= 11 && d.length <= 15 ? d : ''
}
