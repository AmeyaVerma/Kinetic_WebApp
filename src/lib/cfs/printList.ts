import { isMoneyColumn } from '../exportRules'
import { fmtDate, inr } from './core'

type Cell = string | number | null | undefined
const esc = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
/** Columns that hold rupees. The export rule does not know the plain words a bill uses, and "20'", days and boxes stay plain numbers. */
export const isRupees = (h: string) => (isMoneyColumn(h) || /\b(taxable|cgst|sgst|igst|total|due|paid|received|left|debit|credit|net|billed|used on invoices|given back)\b/i.test(h) || /^(0-30 days|31-60|61-90|over 90|over 30 days)$/i.test(h)) && !/credit (days|period)|terms|treatment|teu|open|days left|due (date|this)|^status$|%/i.test(h)

/** The list as a page of its own, with the logo and colours of the invoice: every column of the Excel, on A4 lying down, the heading again on each page. Pure, so it can be tested. */
export function listHtml(name: string, headers: string[], rows: Cell[][], sub: string, money: (h: string, i: number) => boolean = isRupees, logo = '/brand/fedrex.png'): string {
  // a report with a "Total" column of boxes: a rupee column has paise or is named one by its neighbours, so the caller may say which
  const right = headers.map((_, i) => rows.some((r) => typeof r[i] === 'number'))
  const cell = (v: Cell, i: number) => (typeof v === 'number' ? (money(headers[i], i) ? inr(v) : String(v)) : /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) ? fmtDate(String(v)) : v)
  const pt = headers.length > 16 ? 6 : headers.length > 12 ? 7 : headers.length > 9 ? 8 : 9
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(name)}</title><style>
@page{size:A4 landscape;margin:9mm 9mm 12mm;@bottom-right{content:"Page " counter(page) " of " counter(pages);font:7pt Inter,Arial,sans-serif;color:#A1938F}}*{box-sizing:border-box}body{margin:0;font:${pt}pt/1.35 Inter,system-ui,Arial,sans-serif;color:#2A1F1D}
header{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:1.2pt solid #C4372F;padding-bottom:2mm;margin-bottom:3mm}header img{height:9mm;display:block;margin-bottom:1mm}header b{font-size:8.5pt}
h1{font-size:15pt;font-weight:800;margin:0;color:#C4372F;text-align:right;text-transform:uppercase}p{margin:1mm 0 0;font-size:8pt;color:#6E625F;text-align:right}table{width:100%;border-collapse:collapse}thead{display:table-header-group}tr{break-inside:avoid}
th,td{padding:1.1mm 1.2mm;text-align:left;vertical-align:top;overflow-wrap:anywhere}td{border-bottom:.5pt solid #F0E4DF}th{background:#C4372F;color:#fff;overflow-wrap:break-word;-webkit-print-color-adjust:exact;print-color-adjust:exact}.r{text-align:right;white-space:nowrap}
</style></head><body><header><div><img src="${esc(logo)}" alt=""><b>FEDREX TERMINALS</b></div><div><h1>${esc(name)}</h1><p>${esc(sub)}</p></div></header><table><thead><tr>${headers.map((h, i) => `<th${right[i] ? ' class="r"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${headers.map((_, i) => `<td${right[i] ? ' class="r"' : ''}>${esc(cell(r[i], i))}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${headers.length}">No rows.</td></tr>`}</tbody></table></body></html>`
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
