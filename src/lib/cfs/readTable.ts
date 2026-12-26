import { readStatement } from '../spreadsheet'

/**
 * The rows of an Excel or CSV file. On top of .xlsx and .csv it reads the two kinds of ".xls" that are text inside: the file this app's own Excel button
 * makes, and the web-page table many Indian banks give as "Excel".
 */
export async function readTable(file: File): Promise<string[][]> {
  const start = (await file.slice(0, 600).text()).replace(/^\uFEFF/, '').trimStart().toLowerCase()
  if (!start.startsWith('<')) return readStatement(file)
  const text = (await file.text()).replace(/^\uFEFF/, '').trimStart()
  const book = start.includes('urn:schemas-microsoft-com:office:spreadsheet')
  const doc = new DOMParser().parseFromString(text, book ? 'application/xml' : 'text/html')
  const rows = book ? Array.from(doc.getElementsByTagNameNS('*', 'Row')).map((r) => {
    const out: string[] = []
    // a cell can say which column it is in, when empty ones before it were left out
    for (const c of Array.from(r.getElementsByTagNameNS('*', 'Cell'))) { const i = Number(c.getAttribute('ss:Index') ?? 0); while (i > 0 && out.length < Math.min(i, 200) - 1) out.push(''); out.push((c.textContent ?? '').trim()) }
    return out
  }) : Array.from(doc.querySelectorAll('tr')).filter((r) => !r.querySelector('tr')).map((r) => Array.from(r.querySelectorAll('td,th')).map((c) => (c.textContent ?? '').replace(/\s+/g, ' ').trim()))
  const full = rows.filter((r) => r.some(Boolean))
  if (!full.length) throw new Error('No table was found in this file. Save it as .xlsx or .csv and try again.')
  return full
}
