import { containersAnywhere, type Line } from './blParse.ts'

/**
 * Reads a shipping line's invoice from its printed lines (Siddharth, 24 Dec: "yes, build the line invoice reader"). It only fills the upload form:
 * a person checks and saves. Built on the MSC and CMA CGM invoices RKS receives; other lines are read by the same usual headings, and whatever is not
 * found, or does not add up, stays empty rather than guessed.
 */
export interface LineCharge { name: string; qty: number | null; rate: number | null; cur: string | null; inr: number | null }
export interface LineInvoice {
  vendor: string | null; no: string | null; date: string | null; due: string | null; currency: string | null
  taxable: number | null; gst: number | null; total: number | null
  bl: string | null; boxes: string[]; charges: LineCharge[]; kind: 'freight' | 'local' | null
}

const LINES: [RegExp, string][] = [
  [/MSC AGENCY|MEDITERRANEAN SHIPPING/, 'MSC'], [/CMA[ -]?CGM/, 'CMA CGM'], [/MAERSK/, 'Maersk'], [/HAPAG/, 'Hapag-Lloyd'], [/OCEAN NETWORK EXPRESS/, 'ONE'], [/COSCO/, 'COSCO'], [/EVERGREEN/, 'Evergreen'],
  [/OOCL|ORIENT OVERSEAS/, 'OOCL'], [/YANG MING/, 'Yang Ming'], [/\bZIM\b/, 'ZIM'], [/\bHMM\b|HYUNDAI MERCHANT/, 'HMM'], [/WAN HAI/, 'Wan Hai'], [/PACIFIC INTERNATIONAL LINES/, 'PIL'], [/GEMLINE/, 'Gemline'], [/\bGNV\b/, 'GNV'], [/EMIRATES SHIPPING/, 'Emirates Shipping'],
]
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
/** "14-Dec-2026", "20 DEC 2026", "14/12/2026", "2026-12-14" as 2026-12-14; day first, as printed in India. */
export function invoiceDate(v: string | null): string | null {
  const s = (v ?? '').toUpperCase()
  const iso = (y: number, m: number, d: number) => { const t = new Date(Date.UTC(y, m - 1, d)); return y > 2000 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null }
  let m = s.match(/\b(\d{4})-(\d{2})-(\d{2})\b/); if (m) return iso(+m[1], +m[2], +m[3])
  m = s.match(/\b(\d{1,2})[-\s/.]([A-Z]{3})[A-Z]*[-\s/.,]+(\d{4}|\d{2})\b/); if (m && MONTHS.includes(m[2])) return iso(+m[3] < 100 ? 2000 + +m[3] : +m[3], MONTHS.indexOf(m[2]) + 1, +m[1])
  m = s.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/); return m ? iso(+m[3], +m[2], +m[1]) : null
}
const NUM = String.raw`\d[\d,]*(?:\.\d+)?`
const num = (v: string | null | undefined): number | null => { const m = (v ?? '').match(new RegExp(NUM)); return m ? Number(m[0].replace(/,/g, '')) : null }
const up = (s: string) => s.toUpperCase().replace(/\s+/g, ' ').trim()

/** Every value printed for a heading: after it in its own cell, else the next cell of the row, else the cell right under it. */
function valuesOf(lines: Line[], label: RegExp, good: (v: string) => boolean): string[] {
  const out: string[] = []
  lines.forEach((l, i) => l.cells.forEach((c, k) => {
    const m = up(c.text).match(label)
    if (!m) return
    const rest = up(c.text).slice((m.index ?? 0) + m[0].length).replace(/^[\s:.#-]+/, '')
    if (rest && good(rest)) { out.push(rest); return }
    const next = l.cells[k + 1]
    if (next && good(up(next.text))) { out.push(up(next.text)); return }
    for (const under of lines.slice(i + 1, i + 3)) {
      if (l.y - under.y > 40) break
      const u = under.cells.find((x) => Math.abs(x.x - c.x) <= 25)
      if (u && good(up(u.text))) { out.push(up(u.text)); return }
    }
  }))
  return out
}
const money = (v: string) => /^(INR|USD|EUR|RS\.?|₹|\$|€|\(INR\)|\(USD\)|[\s:])*\d[\d,]*\.\d{2}\s*(INR|USD|EUR)?$/.test(v)
const FREIGHT = /\b(SEA ?FREIGHT|OCEAN FREIGHT|BASIC FREIGHT)\b/

export function readLineInvoice(lines: Line[]): LineInvoice {
  const text = lines.map((l) => l.text).join('\n'), U = up(text)
  const first = (label: RegExp, good: (v: string) => boolean) => valuesOf(lines, label, good)[0] ?? null
  const isNo = (v: string) => /^[A-Z0-9][A-Z0-9/-]{4,24}$/.test(v) && /\d{3}/.test(v) && !invoiceDate(v)
  // CMA CGM prints the number alone under "IMPORT INVOICE"
  const no = first(/\b(TAX )?INVOICE (NO|NUMBER|#)\b\.?/, isNo) ?? first(/^(IMPORT|EXPORT) INVOICE$/, isNo) ?? first(/\b(BILL|DOCUMENT) (NO|NUMBER)\b\.?/, isNo)
  const isDate = (v: string) => !!invoiceDate(v)
  const date = invoiceDate(first(/\bINVOICE DATE\b/, isDate) ?? first(/^DATE\b|\bDATE OF ISSUE\b/, isDate))
  const due = invoiceDate(first(/\bDUE DATE\b|\bPAYABLE BY\b/, isDate))
  const taxable = num(first(/\bTAXABLE VALUE\b(?: ?\((INR|USD)\))?|\bTOTAL EXCLUDING TAX\b|\bTOTAL TAXABLE (AMOUNT|VALUE)\b|\bSUB ?-?TOTAL\b/, money))
  const gst = num(first(/\bTOTAL GST(?: TAX| AMOUNT)?\b(?: ?\((INR|USD)\))?|\bTOTAL TAX(?: AMOUNT)?\b/, money))
  const totalText = first(/\bTOTAL INVOICE (AMOUNT|VALUE)\b|\bTOTAL INCLUDING TAX\b|\bGRAND TOTAL\b|\b(NET|TOTAL) (AMOUNT )?PAYABLE\b|\bTOTAL AMOUNT\b/, money)
  let total = num(totalText)
  if (total === null && taxable !== null && gst !== null) total = Math.round((taxable + gst) * 100) / 100

  const charges: LineCharge[] = []
  for (const l of lines) {
    const t = up(l.text)
    // MSC: name, HSN, qty x rate, currency, total in it, rate of exchange, total INR
    let m = t.match(new RegExp(`^(.+?)\\s+(99\\d{4})\\s+(${NUM}) X (${NUM})\\s+(INR|USD|EUR)\\s+(${NUM})\\s+(${NUM})\\s+(${NUM})`))
    if (m) { charges.push({ name: m[1].replace(/^\w+ - /, '').replace(/[\s/-]+$/, ''), qty: num(m[3]), rate: num(m[4]), cur: m[5], inr: num(m[8]) }); continue }
    // CMA CGM: size, name, tax code, "8UNI", "902.00USD", amount, amount in INR
    m = t.match(new RegExp(`^(?:\\d{2}[A-Z]{2} [A-Z] )?(.+?)\\s+(?:TEMPORARY WEB LAYOUT)?[A-Z]{2}\\s+(${NUM})\\s?(?:UNI|FIX|UNT|TEU|BL)\\s+(${NUM})\\s?(INR|USD|EUR)\\s+(${NUM})\\s+(${NUM})$`))
    if (m) charges.push({ name: m[1], qty: num(m[2]), rate: num(m[3]), cur: m[4], inr: num(m[6]) })
  }
  const bl = first(/\bB\/L (NO|NUMBER)\b\.?|\bBILL OF LADING\b(?: NO\b\.?| NUMBER\b)?|\bBL (NO|NUMBER)\b\.?/, isNo)
  const freight = charges.length ? charges.some((c) => FREIGHT.test(c.name)) : FREIGHT.test(U)
  const cur = /\b(INR|USD|EUR)\b/
  return {
    // the issuer stands in the heading: RKS's own address and the bank come later
    vendor: LINES.find(([re]) => re.test(up(lines.slice(0, 12).map((l) => l.text).join(' '))))?.[1] ?? LINES.find(([re]) => re.test(U))?.[1] ?? null,
    no, date, due, currency: total === null ? null : (totalText?.match(cur)?.[1] ?? (/TOTAL INVOICE AMOUNT INR|AMOUNT IN INR|RUPEES|₹/.test(U) || /\bINR\b/.test(U) && !/\bUSD\b/.test(U) ? 'INR' : U.match(cur)?.[1] ?? 'INR')),
    taxable, gst, total, bl, boxes: containersAnywhere({ containers: [], _text: text }), charges, kind: freight ? 'freight' : charges.length || total !== null ? 'local' : null,
  }
}

/** Taxable and GST make the total (a rupee of rounding allowed); null when one is missing. */
export function addsUp(v: Pick<LineInvoice, 'taxable' | 'gst' | 'total'>): boolean | null {
  return v.taxable === null || v.gst === null || v.total === null ? null : Math.abs(v.taxable + v.gst - v.total) <= 1
}
/** The charge names as Zoho prints them, so freight and locals are told apart the same way (companyFunds isFreightBill). */
export const chargeText = (v: Pick<LineInvoice, 'charges'>) => v.charges.map((c) => c.name.replace(/SEAFREIGHT/g, 'SEA FREIGHT')).join(' | ')
