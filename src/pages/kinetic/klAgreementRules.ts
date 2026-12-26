/**
 * The agent agreement's charge rows (SQL 3540, owner's decision D6): typed fast, pasted from Excel, copied from import to export or from another agreement.
 * Pure rules, no database, so tests/kinetic can run them.
 */
export type Dir = 'Export' | 'Import'
export interface ChargeRow {
  direction: Dir; chargeName: string; rate20: string; rate40: string; rateBl: string; rateText: string; currency: string
  collectedBy: 'agent' | 'kinetic'; us: string; agent: string; port: string
}
export const blankCharge = (direction: Dir, currency = 'USD'): ChargeRow => ({ direction, chargeName: '', rate20: '', rate40: '', rateBl: '', rateText: '', currency, collectedBy: 'agent', us: '', agent: '', port: '' })

const n = (v: string) => { const t = v.replace(/[,\s%]/g, ''); return t === '' ? 0 : Number(t) }
export const shareSum = (c: Pick<ChargeRow, 'us' | 'agent' | 'port'>) => Math.round((n(c.us) + n(c.agent) + n(c.port)) * 100) / 100
export const isBlank = (c: ChargeRow) => !c.chargeName.trim() && !c.rate20 && !c.rate40 && !c.rateBl && !c.rateText && !c.us && !c.agent && !c.port

/** What is wrong with a row, in words, or an empty string. An empty row is left out when saving. */
export function chargeProblem(c: ChargeRow, all: ChargeRow[] = []): string {
  if (isBlank(c)) return ''
  if (!c.chargeName.trim()) return 'Type the name of the charge.'
  for (const [k, v] of [['20\'', c.rate20], ['40\'', c.rate40], ['per BL', c.rateBl]] as const)
    if (v.trim() && !(n(v) >= 0)) return `The ${k} amount is not a number.`
  for (const [k, v] of [['Our', c.us], ['The agent\'s', c.agent], ['The port\'s', c.port]] as const) if (v.trim() && !(n(v) >= 0)) return `${k} share is not a number.`
  if (!/^[A-Z]{3}$/.test(c.currency)) return 'The currency has three letters, for example USD.'
  if (!c.rate20 && !c.rate40 && !c.rateBl && !c.rateText.trim()) return 'Type a rate, or a note such as "as per tariff".'
  const s = shareSum(c)
  if (s !== 100) return `The shares make ${s}%. They must add up to 100.`
  const name = c.chargeName.trim().toLowerCase()
  if (all.filter((x) => x.direction === c.direction && x.chargeName.trim().toLowerCase() === name).length > 1) return `${c.chargeName.trim()} is typed twice for ${c.direction.toLowerCase()}.`
  return ''
}

/** Rows ready to be sent: empty rows out, numbers without commas or % signs. */
export const cleanCharges = (rows: ChargeRow[]) => rows.filter((c) => !isBlank(c)).map((c) => ({
  direction: c.direction, charge_name: c.chargeName.trim(), rate_20: num(c.rate20), rate_40: num(c.rate40), rate_bl: num(c.rateBl), rate_text: c.rateText.trim(), currency: c.currency,
  collected_by: c.collectedBy, kinetic_share_pct: String(n(c.us)), agent_share_pct: String(n(c.agent)), port_share_pct: String(n(c.port)),
}))
const num = (v: string) => (v.trim() ? String(n(v)) : '')

/** The rows of one direction again for the other one; a charge that stands there already is left as it is. */
export function copyDirection(rows: ChargeRow[], from: Dir): ChargeRow[] {
  const to: Dir = from === 'Import' ? 'Export' : 'Import'
  const have = new Set(rows.filter((r) => r.direction === to && r.chargeName.trim()).map((r) => r.chargeName.trim().toLowerCase()))
  const add = rows.filter((r) => r.direction === from && !isBlank(r) && !have.has(r.chargeName.trim().toLowerCase())).map((r) => ({ ...r, direction: to }))
  return [...rows.filter((r) => !(r.direction === to && isBlank(r))), ...add]
}

type Field = Exclude<keyof ChargeRow, 'direction'> | 'direction'
const ORDER: Field[] = ['chargeName', 'rate20', 'rate40', 'rateBl', 'currency', 'collectedBy', 'us', 'agent', 'port']
const HEAD: [RegExp, Field][] = [
  [/^(import|export|direction|imp\W*exp|type)/i, 'direction'], [/collect/i, 'collectedBy'], [/^(cur|ccy)/i, 'currency'],
  [/(20).*(rate|ft|'|gp|dv)?$/i, 'rate20'], [/(40|45)/i, 'rate40'], [/\bB\/?L\b|per bl|shipment/i, 'rateBl'],
  [/agent/i, 'agent'], [/port|terminal/i, 'port'], [/principal|kinetic|\bus\b|\bour|\bwe\b/i, 'us'], [/charge|description|particular|name/i, 'chargeName'], [/note|remark|tariff/i, 'rateText'],
]
const fieldOf = (h: string): Field | null => HEAD.find(([re]) => re.test(h.trim()))?.[1] ?? null

/**
 * Cells copied from Excel. With a heading row the columns may stand in any order; without one they are read as
 * Charge, 20', 40', per BL, currency, collected by, us %, agent %, port %. One share left empty is filled up to 100.
 */
export function pasteCharges(text: string, direction: Dir, currency = 'USD'): { rows: ChargeRow[]; skipped: number } {
  const lines = text.replace(/\r/g, '').split('\n').map((l) => l.split('\t').map((c) => c.trim())).filter((c) => c.some(Boolean))
  if (!lines.length) return { rows: [], skipped: 0 }
  const guess = lines[0].map(fieldOf)
  // a heading may be just 20 or 40, but only beside the word Charge: "THC  20  40" is a row of rates
  const named = lines[0].some((c) => /^\W*(charges?|charge name|name of (the )?charge|description|particulars?)\W*$/i.test(c))
  const headed = guess.filter(Boolean).length >= 2 && lines[0].every((c) => !/^\d+([.,]\d+)?%?$/.test(c) || (named && /^(20|40|45)$/.test(c)))
  const cols: (Field | null)[] = headed ? guess : ORDER
  let skipped = 0
  const rows: ChargeRow[] = []
  for (const cells of headed ? lines.slice(1) : lines) {
    const r = blankCharge(direction, currency)
    cells.forEach((v, i) => {
      const f = cols[i]
      if (!f || !v) return
      if (f === 'direction') { if (/^exp/i.test(v)) r.direction = 'Export'; else if (/^imp/i.test(v)) r.direction = 'Import' }
      else if (f === 'collectedBy') r.collectedBy = /agent/i.test(v) ? 'agent' : /kinetic|us|principal|we/i.test(v) ? 'kinetic' : 'agent'
      else if (f === 'currency') r.currency = v.toUpperCase().slice(0, 3)
      else if (f === 'us' || f === 'agent' || f === 'port') r[f] = share(v)
      else if (f === 'rate20' || f === 'rate40' || f === 'rateBl') { const m = v.replace(/,/g, '').match(/\d+(\.\d+)?/); if (m) r[f] = m[0]; else r.rateText = v }
      else r[f] = v
    })
    if (!r.chargeName) { skipped++; continue }
    const empty = (['us', 'agent', 'port'] as const).filter((k) => !r[k])
    if (empty.length && empty.length < 3) { const left = 100 - shareSum(r); if (left >= 0) { r[empty[0]] = String(left); for (const k of empty.slice(1)) r[k] = '0' } }
    rows.push(r)
  }
  return { rows, skipped }
}
/** 50, 50% and 0.5 (Excel's own percent) all mean fifty. */
const share = (v: string) => { const x = n(v); if (!Number.isFinite(x)) return ''; return String(!v.includes('%') && x > 0 && x <= 1 && /[.,]/.test(v) ? Math.round(x * 10000) / 100 : x) }

/** The next cell for the arrow keys and Enter in a grid of inputs named data-cell="row:col". */
export function nextCell(key: string, row: number, col: number, rows: number): [number, number] | null {
  if (key === 'ArrowDown' || key === 'Enter') return row + 1 < rows ? [row + 1, col] : null
  if (key === 'ArrowUp') return row > 0 ? [row - 1, col] : null
  return null
}
