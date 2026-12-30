import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useBackState } from '../../lib/backState'
import { useExportAll } from '../../lib/exportAll'

/**
 * P3 screen-fit: every long list shows 15 rows by default with a 15 / 25 / 50 picker (remembered per screen on this device), and scrolls inside its own
 * area under a fixed header, so the page itself does not scroll for a long list. Use `usePaging` for the rows and `<Pager>` under the table.
 */
export const PAGE_SIZES = [15, 25, 50] as const
// a list with its own starting size keeps its choice under its own key, so a 15 remembered from before does not hide the new start
const key = (screen: string, start = 15) => `sd.pagesize.${screen}${start === 15 ? '' : `.s${start}`}`

/** `start` is the rows a page shows until the person picks another size (15 for most lists; RKS Bookings and the Parties list start on 50). */
export function usePaging<T>(rows: T[], screen: string, start = 15) {
  const [size, setSizeState] = useState<number>(() => { try { const n = Number(localStorage.getItem(key(screen, start))); return (PAGE_SIZES as readonly number[]).includes(n) ? n : start } catch { return start } })
  // Siddharth (21 Dec): the page you were on comes back on Back (a named list only; 'table' is the shared fallback name)
  const [page, setPage] = useBackState(screen && screen !== 'table' ? `page.${screen}` : '', 0)
  const pages = Math.max(1, Math.ceil(rows.length / size))
  // while the rows are still loading there is one empty page: keep the page asked for until they arrive
  useEffect(() => { if (rows.length) setPage((p) => Math.min(p, pages - 1)) }, [pages, rows.length, setPage])
  const setSize = (n: number) => { setSizeState(n); setPage(0); try { localStorage.setItem(key(screen, start), String(n)) } catch { /* private mode */ } }
  const whole = useExportAll()
  const pageRows = useMemo(() => (whole ? rows : rows.slice(page * size, page * size + size)), [rows, page, size, whole])
  return { pageRows, page, setPage, size, setSize, pages, total: rows.length }
}

export function Pager({ p }: { p: { page: number; setPage: (n: number) => void; size: number; setSize: (n: number) => void; pages: number; total: number } }) {
  if (p.total <= PAGE_SIZES[0] && p.size === 15) return <div data-no-export className="px-4 py-1.5 text-right text-[11px] text-muted">{p.total} row{p.total === 1 ? '' : 's'}</div>
  const from = p.total === 0 ? 0 : p.page * p.size + 1
  const to = Math.min(p.total, (p.page + 1) * p.size)
  return (
    <div data-no-export className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-2 text-xs text-muted">
      <span>{from}–{to} of {p.total}</span>
      <div className="flex items-center gap-3">
        <label className="flex items-center gap-1.5">Rows
          <select value={p.size} onChange={(e) => p.setSize(Number(e.target.value))} className="rounded-input border border-line bg-surface px-1.5 py-1 text-xs text-heading">
            {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <button type="button" disabled={p.page === 0} onClick={() => p.setPage(p.page - 1)} aria-label="Previous page" className="rounded-input border border-line p-1 disabled:opacity-40"><ChevronLeft size={14} /></button>
        <span>Page {p.page + 1} of {p.pages}</span>
        <button type="button" disabled={p.page >= p.pages - 1} onClick={() => p.setPage(p.page + 1)} aria-label="Next page" className="rounded-input border border-line p-1 disabled:opacity-40"><ChevronRight size={14} /></button>
      </div>
    </div>
  )
}
