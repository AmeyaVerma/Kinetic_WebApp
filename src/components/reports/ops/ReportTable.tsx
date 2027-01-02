import { useShowAll } from '../../../lib/exportAll'
import { useMemo, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, FileDown, FileSpreadsheet, FileText } from 'lucide-react'
import { RowOpen } from '../../ui/RowOpen'
import { useAccess } from '../../../lib/access'
import { useAuthStore } from '../../../store/useAuthStore'
import { useCompanyBrand } from '../../../lib/useCompanyBrand'
import { exportTable, type ExportKind, type ExportTable } from './exportReport'
import { fmtNum, sortBy } from './opsReportData'
import { useBackState } from '../../../lib/backState'

export interface Col {
  key: string
  label: string
  /** Numbers sit to the right in a mono font, and sort as numbers. */
  num?: boolean
  /** How the cell shows on screen (the export always uses the raw value). */
  render?: (row: Record<string, string | number>) => ReactNode
  /** Sort by this other field of the row (e.g. a month column sorts by its YYYY-MM, not by its name). */
  sortKey?: string
}

const th = 'px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wide text-text-muted select-none'

/** Excel, PDF and CSV buttons for one table. Hidden for anyone without the Reports export key. */
export function ExportButtons({ build }: { build: () => ExportTable }) {
  const access = useAccess()
  const company = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? '')
  const { logoUrl } = useCompanyBrand()
  const [busy, setBusy] = useState<ExportKind | null>(null)
  const [msg, setMsg] = useState('')
  if (!access.can('rep.bookings.export.use')) return null
  const run = async (kind: ExportKind) => {
    setBusy(kind); setMsg('')
    try { const why = await exportTable(kind, build(), { company, logoUrl }); if (why) setMsg(why) } catch (e) { setMsg(e instanceof Error ? e.message : 'The download did not work.') } finally { setBusy(null) }
  }
  const btn = 'inline-flex items-center gap-1 rounded-btn border border-border bg-surface px-2 py-1 text-[12px] text-text hover:bg-surface-head disabled:opacity-50'
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <button type="button" className={btn} disabled={!!busy} onClick={() => void run('xlsx')} title="Formatted Excel"><FileSpreadsheet size={13} />{busy === 'xlsx' ? 'Preparing…' : 'Excel'}</button>
      <button type="button" className={btn} disabled={!!busy} onClick={() => void run('pdf')} title="PDF"><FileText size={13} />{busy === 'pdf' ? 'Preparing…' : 'PDF'}</button>
      <button type="button" className={btn} disabled={!!busy} onClick={() => void run('csv')} title="CSV"><FileDown size={13} />CSV</button>
      {msg && <span className="text-[11px] text-danger">{msg}</span>}
    </span>
  )
}

/**
 * A sortable table (click any column heading), with a totals line and the export buttons. Shows the first 300 lines on screen;
 * the downloads always carry every line.
 */
export function ReportTable({ title, subtitle, cols, rows, total, sort: initial, empty = 'Nothing matches this choice.', toolbar, onRow }: {
  title: string
  subtitle?: string[]
  cols: Col[]
  rows: Record<string, string | number>[]
  total?: Record<string, string | number>
  sort?: { col: string; desc: boolean }
  empty?: string
  toolbar?: ReactNode
  onRow?: (row: Record<string, string | number>) => void
}) {
  const [sort, setSort] = useBackState(`report-table.${cols.map((c) => c.key).join()}`, initial ?? { col: cols.find((c) => c.num)?.key ?? cols[0].key, desc: true })
  const [all, setAll] = useShowAll()
  const sorted = useMemo(() => {
    const c = cols.find((x) => x.key === sort.col)
    return c ? sortBy(rows, (r) => (c.num ? Number(r[c.key] ?? 0) : String(r[c.sortKey ?? c.key] ?? r[c.key] ?? '')), sort.desc) : rows
  }, [rows, cols, sort])
  const shown = all ? sorted : sorted.slice(0, 300)
  const click = (c: Col) => setSort((s) => (s.col === c.key ? { col: c.key, desc: !s.desc } : { col: c.key, desc: !!c.num }))
  const build = (): ExportTable => ({
    title, subtitle,
    headers: cols.map((c) => c.label),
    rows: sorted.map((r) => cols.map((c) => r[c.key] ?? '')),
    total: total ? cols.map((c) => total[c.key] ?? '') : undefined,
  })
  return (
    <div className="rounded-card border border-border bg-surface">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <span className="text-[12px] text-text-2">{fmtNum(rows.length)} {rows.length === 1 ? 'line' : 'lines'}</span>
        {toolbar}
        <span className="ml-auto"><ExportButtons build={build} /></span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-[12px]">
          <thead>
            <tr className="bg-surface-head">
              {cols.map((c) => (
                <th key={c.key} className={`${th} ${c.num ? 'text-right' : 'text-left'}`} aria-sort={sort.col === c.key ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
                  <button type="button" onClick={() => click(c)} className={`inline-flex items-center gap-1 uppercase hover:text-text ${sort.col === c.key ? 'text-text' : ''}`}>
                    {c.label}{sort.col === c.key && (sort.desc ? <ArrowDown size={11} /> : <ArrowUp size={11} />)}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => (
              <tr key={i} onClick={onRow ? () => onRow(r) : undefined} className={`h-10 border-t border-border ${onRow ? 'cursor-pointer hover:bg-surface-head' : ''}`}>
                {cols.map((c) => (
                  <td key={c.key} className={`px-3 ${c.num ? 'text-right font-mono text-text' : 'text-text-2'} ${c.key === cols[0].key ? 'text-text' : ''}`}>
                    {((v: ReactNode) => (onRow && c.key === cols[0].key ? <RowOpen>{v}</RowOpen> : v))(c.render ? c.render(r) : c.num ? fmtNum(Number(r[c.key] ?? 0)) : (r[c.key] || '—'))}
                  </td>
                ))}
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={cols.length} className="px-4 py-10 text-center text-text-muted">{empty}</td></tr>}
          </tbody>
          {total && rows.length > 0 && (
            <tfoot>
              <tr className="h-10 border-t-2 border-border bg-surface-head font-semibold">
                {cols.map((c) => <td key={c.key} className={`px-3 ${c.num ? 'text-right font-mono' : ''} text-text`}>{c.num && typeof total[c.key] === 'number' ? fmtNum(total[c.key] as number) : total[c.key] ?? ''}</td>)}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {sorted.length > shown.length && (
        <button type="button" onClick={() => setAll(true)} className="w-full border-t border-border px-3 py-2 text-[12px] text-accent hover:bg-surface-head">Show all {fmtNum(sorted.length)} lines (the downloads always have them all)</button>
      )}
    </div>
  )
}
