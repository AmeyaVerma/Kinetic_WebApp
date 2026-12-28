import { csvText } from './csvText'
import { exportMoneyDrop, logExport } from './exportLog'
/** Turn an array of flat objects into a CSV string and trigger a browser download. */
export async function downloadCsv(filename: string, rows: Record<string, unknown>[]) {
  if (rows.length === 0) return

  const all = Object.keys(rows[0])
  const drop = await exportMoneyDrop(all)
  const headers = all.filter((_, i) => !drop.has(i))
  if (headers.length === 0) { window.alert('Every column in this list holds money, which you may not export.'); return }
  logExport('csv', filename, rows.length)

  const blob = new Blob([csvText(headers, rows)], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}
