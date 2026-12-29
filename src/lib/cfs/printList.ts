import { isMoneyColumn } from '../exportRules'
import { fmtDate, inr } from './core'

type Cell = string | number | null | undefined
const esc = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
/** Columns that hold rupees. The export rule does not know the plain words a bill uses, and "20'", days and boxes stay plain numbers. */
export const isRupees = (h: string) => (isMoneyColumn(h) || /\b(taxable|cgst|sgst|igst|total|due|paid|received|left|debit|credit|net|billed|used on invoices|given back)\b/i.test(h) || /^(0-30 days|31-60|61-90|over 90|over 30 days)$/i.test(h)) && !/credit (days|period)|terms|treatment|teu|open|days left|due (date|this)|^status$|%/i.test(h)

/** The list as a page of its own: every column of the Excel, on A4 lying down, the heading again on each page. Pure, so it can be tested. */
export function listHtml(name: string, headers: string[], rows: Cell[][], sub: string, money: (h: string, i: number) => boolean = isRupees): string {
  // a report with a "Total" column of boxes: a rupee column has paise or is named one by its neighbours, so the caller may say which
  const right = headers.map((_, i) => rows.some((r) => typeof r[i] === 'number'))
  const cell = (v: Cell, i: number) => (typeof v === 'number' ? (money(headers[i], i) ? inr(v) : String(v)) : /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) ? fmtDate(String(v)) : v)
  const pt = headers.length > 16 ? 6 : headers.length > 12 ? 7 : headers.length > 9 ? 8 : 9
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(name)}</title><style>
@page{size:A4 landscape;margin:9mm}*{box-sizing:border-box}body{margin:0;font:${pt}pt/1.35 Inter,system-ui,Arial,sans-serif;color:#111}
h1{font-size:13pt;margin:0}p{margin:1mm 0 3mm;font-size:8.5pt;color:#555}table{width:100%;border-collapse:collapse}thead{display:table-header-group}tr{break-inside:avoid}
th,td{border:.4pt solid #bbb;padding:.8mm 1mm;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{background:#f3ece8;overflow-wrap:break-word;-webkit-print-color-adjust:exact;print-color-adjust:exact}.r{text-align:right;white-space:nowrap}
</style></head><body><h1>${esc(name)}</h1><p>${esc(sub)}</p><table><thead><tr>${headers.map((h, i) => `<th${right[i] ? ' class="r"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${headers.map((_, i) => `<td${right[i] ? ' class="r"' : ''}>${esc(cell(r[i], i))}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${headers.length}">No rows.</td></tr>`}</tbody></table></body></html>`
}

/** Opens the browser's print window (Save as PDF) with only the list on it, so nothing on the right is cut off. */
export function printList(name: string, headers: string[], rows: Cell[][], sub: string, money?: (h: string, i: number) => boolean) {
  document.getElementById('fx-print')?.remove()
  const f = document.createElement('iframe')
  f.id = 'fx-print'; f.title = 'Print'; f.setAttribute('aria-hidden', 'true')
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
  f.onload = () => { const w = f.contentWindow; if (!w) return; w.focus(); w.print() }
  f.srcdoc = listHtml(name, headers, rows, sub, money)
  document.body.appendChild(f)
}
