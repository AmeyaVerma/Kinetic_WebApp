import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Download, FileText } from 'lucide-react'
import { downloadPdf, downloadXlsx, sheetBrand, type SheetSpec } from '../../lib/dsrDownload'
import { useShowAll } from '../../lib/exportAll'
import { useCompanyBrand } from '../../lib/useCompanyBrand'
import { Card } from '../ops/ui'
import { toastError } from '../ui/Toast'
import '../finance/section/office.css'
import './figures.css'

/** PDF and Excel of one table or summary, with the company's name and logo (change 21). */
export function FileButtons({ spec, file }: { spec: () => Pick<SheetSpec, 'title' | 'heading' | 'subtitle' | 'cols' | 'rows' | 'rowKinds' | 'noGroups'>; file: string }) {
  const brand = useCompanyBrand(), [busy, setBusy] = useState('')
  const get = async (kind: 'excel' | 'pdf') => {
    setBusy(kind)
    try { const m = await (kind === 'excel' ? downloadXlsx : downloadPdf)({ ...spec(), ...sheetBrand(brand.name, brand.logoUrl) }, file); if (m) toastError(m) } catch { toastError('The file could not be made. Try again.') }
    setBusy('')
  }
  return <span className="inline-flex flex-none gap-2">
    <button type="button" className="ops-btn" aria-label={`PDF: ${file}`} disabled={!!busy} onClick={() => void get('pdf')}><FileText size={15} aria-hidden="true" /> {busy === 'pdf' ? 'Making it' : 'PDF'}</button>
    <button type="button" className="ops-btn" aria-label={`Excel: ${file}`} disabled={!!busy} onClick={() => void get('excel')}><Download size={15} aria-hidden="true" /> {busy === 'excel' ? 'Making it' : 'Excel'}</button>
  </span>
}

export interface Col<T> {
  head: string
  /** what is sorted and written in the files; null = not known */
  v: (r: T) => string | number | null
  /** how it is written in the PDF and Excel, when not as `v` (a day) */
  file?: (r: T) => string
  /** how it looks on the screen; default: the value, numbers in Indian grouping */
  show?: (r: T) => ReactNode
  /** a number column: right, and added up unless `sum` is false or a figure of its own */
  num?: boolean
  sum?: false | number | null
  fmt?: (n: number) => string
  tone?: (n: number) => string
  strong?: boolean
  wrap?: boolean
}
const plain = (n: number) => Math.round(n).toLocaleString('en-IN')
const dec = (n: number) => String(Math.round(n * 100) / 100)

/**
 * One table of figures: sorted by a press on a heading, its total at the foot, the first rows and then all of them, and the same table as PDF and Excel.
 * A row opens what stands behind it.
 */
export function FigTable<T>({ title, note, cols, rows, id, to, max = 10, period, empty, foot, testId, total = true, totalWord = 'Total' }: {
  title: string; note?: ReactNode; cols: Col<T>[]; rows: T[]; id: (r: T) => string; to?: (r: T) => string | null; max?: number; /** lines printed under the title of the files */ period: string[]; empty: string; foot?: ReactNode; testId?: string; total?: boolean; /** what the last row is called */ totalWord?: string
}) {
  const go = useNavigate(), [all, setAll] = useShowAll(), [by, setBy] = useState<{ i: number; down: boolean } | null>(null)
  const val = (c: Col<T>, r: T) => c.v(r)
  const list = by ? [...rows].sort((a, b) => { const c = cols[by.i], x = val(c, a), y = val(c, b); if (x === null || y === null) return Number(x === null) - Number(y === null); const n = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y)); return by.down ? -n : n }) : rows
  const sums = cols.map((c) => (!c.num || c.sum === false ? null : c.sum !== undefined ? c.sum : rows.every((r) => val(c, r) === null) ? null : rows.reduce((a, r) => a + (Number(val(c, r)) || 0), 0)))
  const cell = (c: Col<T>, r: T) => { if (c.file) return c.file(r); const v = val(c, r); return v === null ? '' : typeof v === 'number' ? dec(v) : v }
  const withTotal = total && rows.length > 1 && sums.some((s) => s !== null)
  const spec = () => ({ title, heading: [title], subtitle: period, noGroups: true, cols: cols.map((c) => ({ label: c.head, group: '' })), rows: [...list.map((r) => cols.map((c) => cell(c, r))), ...(withTotal ? [cols.map((_, i) => (i === 0 ? totalWord : sums[i] === null ? '' : dec(sums[i]!)))] : [])], rowKinds: [...list.map(() => 'row' as const), ...(withTotal ? ['total' as const] : [])] })
  const shown = all ? list : list.slice(0, max)
  return <Card title={<span>{title}{rows.length > max && !all && <span className="ml-2 text-[12.5px] font-normal text-text-muted">{max} of {rows.length}</span>}</span>} right={rows.length ? <FileButtons spec={spec} file={`${title}, ${period[0] ?? ''}`.replace(/\s*·\s*/g, ', ').replace(/→/g, 'to')} /> : undefined}>
    <div data-testid={testId}>
      {note && <p className="cf-foot" style={{ paddingBottom: 6 }}>{note}</p>}
      {!rows.length ? <p className="cf-foot" style={{ paddingTop: 10 }}>{empty}</p> : <div className="cf-table"><table className="oex-table keep">
        <thead><tr>{cols.map((c, i) => <th key={c.head} scope="col" className={c.num ? 'r' : undefined} aria-sort={by?.i === i ? (by.down ? 'descending' : 'ascending') : undefined}>
          <button type="button" className="cf-sort" title={`Sort by ${c.head}`} onClick={() => setBy((b) => (b?.i === i ? (b.down === !!c.num ? { i, down: !b.down } : null) : { i, down: !!c.num }))}>{c.head}{by?.i === i ? (by.down ? ' ↓' : ' ↑') : ''}</button></th>)}</tr></thead>
        <tbody>{shown.map((r) => { const href = to?.(r); return <tr key={id(r)} className={href ? 'cf-row-link' : undefined} onClick={href ? (e) => { if (!(e.target as HTMLElement).closest('a, button')) go(href) } : undefined}>
          {cols.map((c, i) => { const v = val(c, r); return <td key={c.head} className={[c.num ? 'r' : '', c.wrap ? 'cf-wrap' : '', c.strong ? 'cf-strong' : '', c.tone && typeof v === 'number' ? c.tone(v) : ''].filter(Boolean).join(' ') || undefined}>
            {i === 0 && href ? <a className="oex-link" href={href} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); go(href) }}>{c.show ? c.show(r) : v}</a> : c.show ? c.show(r) : v === null || v === '' ? <span className="oex-mut">—</span> : typeof v === 'number' ? (c.fmt ?? plain)(v) : v}</td> })}</tr> })}</tbody>
        {withTotal && <tfoot><tr>{cols.map((c, i) => <td key={c.head} className={c.num ? 'r' : undefined}>{i === 0 ? totalWord : sums[i] === null ? '' : (c.fmt ?? plain)(sums[i]!)}</td>)}</tr></tfoot>}
      </table></div>}
      {rows.length > max && <p className="cf-foot"><button type="button" className="oex-link" onClick={() => setAll((x) => !x)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button></p>}
      {foot && <p className="cf-foot">{foot}</p>}
    </div>
  </Card>
}
