/**
 * Buy rate sheet (quote requests, SQL 1800): an Excel sheet with one buy rate a row, read into rate_cards (side 'buy').
 * Reference only for sales; nothing is priced from it. Pure, so tests/quotes can check it.
 */
export const BUY_SHEET_COLUMNS = ['Line or agent', 'POL', 'POD', 'Box type', 'Charge', 'Rate', 'Currency', 'Valid from', 'Valid to'] as const

export interface BuyRow { vendor: string; pol: string; pod: string; box: string; charge: string; rate: number; currency: string; validFrom: string | null; validTo: string | null }
export interface SheetResult { rows: BuyRow[]; problems: string[] }

const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '')
const ALIASES: Record<string, string[]> = {
  vendor: ['lineoragent', 'line', 'agent', 'vendor', 'carrier', 'shippingline'],
  pol: ['pol', 'portofloading', 'loadport', 'origin', 'from'],
  pod: ['pod', 'portofdischarge', 'dischargeport', 'destination', 'to'],
  box: ['boxtype', 'type', 'equipment', 'container', 'containertype', 'size'],
  charge: ['charge', 'chargename', 'chargecode'],
  rate: ['rate', 'buy', 'buyrate', 'amount', 'cost'],
  currency: ['currency', 'cur', 'ccy'],
  validFrom: ['validfrom', 'from date', 'fromdate', 'effective', 'effectivefrom'],
  validTo: ['validto', 'validtill', 'validuntil', 'expiry', 'todate'],
}

/** dd/mm/yyyy, d-m-yy or yyyy-mm-dd to yyyy-mm-dd; null when blank, undefined when it cannot be read. */
export function readDate(v: string): string | null | undefined {
  const s = v.trim()
  if (!s) return null
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/)
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3]
    const d = Number(m[1]), mo = Number(m[2])
    if (d < 1 || d > 31 || mo < 1 || mo > 12) return undefined
    return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  }
  return undefined
}

export function readBuySheet(columns: string[], rows: string[][]): SheetResult {
  const idx: Partial<Record<keyof typeof ALIASES, number>> = {}
  columns.forEach((c, i) => {
    const n = norm(c)
    for (const [k, names] of Object.entries(ALIASES)) if (idx[k as keyof typeof ALIASES] === undefined && names.map(norm).includes(n)) idx[k as keyof typeof ALIASES] = i
  })
  const need = (['vendor', 'pol', 'pod', 'box', 'rate'] as const).filter((k) => idx[k] === undefined)
  if (need.length) return { rows: [], problems: [`The sheet needs these columns: ${need.map((k) => ({ vendor: 'Line or agent', pol: 'POL', pod: 'POD', box: 'Box type', rate: 'Rate' })[k]).join(', ')}.`] }
  const out: BuyRow[] = []
  const problems: string[] = []
  rows.forEach((cells, i) => {
    const get = (k: keyof typeof ALIASES) => (idx[k] === undefined ? '' : String(cells[idx[k]!] ?? '').trim())
    if (cells.every((c) => !String(c ?? '').trim())) return
    const line = i + 2
    const rate = Number(get('rate').replace(/[, ]/g, ''))
    const from = readDate(get('validFrom'))
    const to = readDate(get('validTo'))
    const cur = (get('currency') || 'USD').toUpperCase()
    const miss = [!get('vendor') && 'line or agent', !get('pol') && 'POL', !get('pod') && 'POD', !get('box') && 'box type',
      !(rate > 0) && 'a rate above 0', from === undefined && 'a valid from date it can read', to === undefined && 'a valid to date it can read',
      !['USD', 'INR', 'EUR', 'AED'].includes(cur) && 'USD, INR, EUR or AED',
      from && to && to < from && 'valid to after valid from'].filter(Boolean)
    if (miss.length) { problems.push(`Row ${line}: needs ${miss.join(', ')}.`); return }
    out.push({ vendor: get('vendor'), pol: get('pol'), pod: get('pod'), box: get('box').toUpperCase().replace(/\s+/g, ''), charge: get('charge') || 'Ocean freight', rate, currency: cur, validFrom: from ?? null, validTo: to ?? null })
  })
  return { rows: out, problems }
}
