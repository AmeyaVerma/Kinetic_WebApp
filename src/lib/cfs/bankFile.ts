/**
 * A bank statement file (Excel or CSV, any Indian bank's layout) to the lines the Bank page loads. The heading row is looked for, the columns are found by their
 * names, and lines without a date or an amount (opening balance, totals, page headings) are left out and counted. Pure: the screen shows the result before anything is saved.
 */
export interface BankRow { date: string; narration: string; ref: string; debit: number; credit: number; balance: number | null; key: string }
export interface BankFile { rows: BankRow[]; skipped: number; problem: string | null }

const MON: Record<string, string> = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' }
/** 26/12/2026, 26-12-26, 26-Dec-2026, 2026-12-26 or an Excel day number; India's order, day first */
export function bankDate(v: string): string {
  const s = (v ?? '').trim()
  if (!s) return ''
  if (/^\d{5}(\.\d+)?$/.test(s)) return new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * 86400000).toISOString().slice(0, 10)
  let y = '', m = '', d = ''
  let x = s.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (x) [, y, m, d] = x
  else if ((x = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4}|\d{2})(?!\d)/))) [, d, m, y] = x
  else if ((x = s.match(/^(\d{1,2})[\s/-]?([A-Za-z]{3})[A-Za-z]*[\s/,-]*(\d{4}|\d{2})(?!\d)/))) { d = x[1]; m = MON[x[2].toLowerCase()] ?? ''; y = x[3] }
  if (!y || !m || !d) return ''
  if (y.length === 2) y = `20${y}`
  const iso = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`
  const t = new Date(`${iso}T00:00:00Z`)
  return Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== iso ? '' : iso
}
/** 1,23,456.78 · (500.00) · 500.00 Dr */
export function bankAmount(v: string): { n: number; side: 'dr' | 'cr' | null } | null {
  const s = (v ?? '').trim()
  if (!s || s === '-') return null
  const side = /\bdr\b\.?$/i.test(s) ? 'dr' : /\bcr\b\.?$/i.test(s) ? 'cr' : null
  const t = s.replace(/\b(dr|cr)\b\.?$/i, '').replace(/[₹,\s]|INR|Rs\.?/gi, '')
  const neg = /^\(.*\)$/.test(t) || t.startsWith('-')
  const n = Number(t.replace(/[()\-+]/g, ''))
  if (!t || !Number.isFinite(n)) return null
  return { n: neg ? -n : n, side }
}
const COL: Record<string, RegExp> = {
  date: /^(txn|tran(s(action)?)?|posting|post)?\.?\s*date( & time| time)?$/i,
  value: /^value\s*(date|dt)$/i,
  narration: /narration|description|particular|remark|details/i,
  ref: /ref(erence)?|chq|cheque|utr|instrument/i,
  debit: /withdraw|debit|^dr\b|paid out|money out/i,
  credit: /deposit|credit|^cr\b|paid in|money in/i,
  balance: /balance/i,
  type: /^(dr\s*\/?\s*cr|cr\s*\/?\s*dr|type|dr\/cr indicator)$/i,
  amount: /^(transaction |txn )?amount/i,
}
export function readBankTable(table: string[][]): BankFile {
  let head = -1; let at: Record<string, number> = {}
  for (let i = 0; i < Math.min(table.length, 60); i++) {
    const cells = table[i].map((c) => (c ?? '').replace(/\s+/g, ' ').replace(/\((inr|rs\.?|₹)\)/i, '').trim()); const f: Record<string, number> = {}
    cells.forEach((c, k) => {
      if (!c || c.length > 60) return
      for (const name of ['type', 'value', 'date', 'balance', 'debit', 'credit', 'amount', 'ref', 'narration']) if (f[name] === undefined && COL[name].test(c)) { f[name] = k; return }
    })
    if (f.date === undefined && f.value !== undefined) f.date = f.value
    if (f.date !== undefined && ((f.debit !== undefined && f.credit !== undefined) || f.amount !== undefined)) { head = i; at = f; break }
  }
  if (head < 0) return { rows: [], skipped: 0, problem: 'No heading row was found. The file needs a Date column and either Debit and Credit (or Withdrawal and Deposit) or one Amount column.' }
  const rows: BankRow[] = []; let skipped = 0; const seen = new Map<string, number>()
  for (const r of table.slice(head + 1)) {
    const g = (k: string) => (at[k] === undefined ? '' : (r[at[k]] ?? '').replace(/\s+/g, ' ').trim())
    const date = bankDate(g('date')) || bankDate(g('value'))
    let debit = 0, credit = 0
    if (at.debit !== undefined && at.credit !== undefined) {
      debit = Math.abs(bankAmount(g('debit'))?.n ?? 0); credit = Math.abs(bankAmount(g('credit'))?.n ?? 0)
    } else {
      const a = bankAmount(g('amount')); const ty = g('type').toLowerCase()
      const side = /^d/.test(ty) ? 'dr' : /^c/.test(ty) ? 'cr' : a?.side ?? (a && a.n < 0 ? 'dr' : a ? 'cr' : null)
      if (a && side === 'dr') debit = Math.abs(a.n); else if (a) credit = Math.abs(a.n)
    }
    if (!date || debit + credit <= 0) { if (r.some((c) => (c ?? '').trim())) skipped++; continue }
    const b = bankAmount(g('balance')); const balance = b ? (b.side === 'dr' ? -Math.abs(b.n) : b.n) : null
    const base = [date, g('ref'), g('narration'), debit.toFixed(2), credit.toFixed(2), balance?.toFixed(2) ?? ''].join('|').toLowerCase()
    const n = (seen.get(base) ?? 0) + 1; seen.set(base, n)
    // two lines that read the same in one file are two payments; the same line in the next file is the same payment
    rows.push({ date, narration: g('narration'), ref: g('ref'), debit, credit, balance, key: n > 1 ? `${base}|${n}` : base })
  }
  return { rows, skipped, problem: rows.length ? null : 'No line with a date and an amount was found in this file.' }
}
