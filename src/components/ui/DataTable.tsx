import type { ReactNode } from 'react'
import { EmptyState } from './EmptyState'
import { Pager, usePaging } from '../list/Pager'

export interface Column<R> {
  key: string
  header: string
  /** 'n' = right-aligned tabular number */
  align?: 'l' | 'n'
  render: (row: R) => ReactNode
}

/** The shared table: 48 px rows, grey uppercase 11.5 px header, row hover, clickable rows, rows fading in 50 ms apart (all at once under reduced motion). */
export function DataTable<R>({ columns, rows, rowKey, onRowClick, empty, stickyFirst, screen }: {
  columns: Column<R>[]
  rows: R[]
  rowKey: (r: R) => string
  onRowClick?: (r: R) => void
  empty?: { title: string; hint?: string; action?: ReactNode }
  /** Keeps the first column pinned (and fully visible) while the rest scrolls sideways. */
  stickyFirst?: boolean
  /** P3: names the screen; turns on 15/25/50 paging and the fixed header (the list scrolls inside its own area). */
  screen?: string
}) {
  const paging = usePaging(rows, screen ?? 'table')
  if (!rows.length && empty) return <EmptyState {...empty} />
  const shown = screen ? paging.pageRows : rows
  return (
    <>
    <div className={`overflow-x-auto ${screen ? 'sd-fit-list' : ''}`}>
      <table className="w-full border-collapse">
        <thead>
          <tr>
            {columns.map((c, ci) => (
              <th key={c.key} className={`${stickyFirst && ci === 0 ? 'sticky left-0 z-30 min-w-[11rem]' : ''} sticky top-0 z-20 border-b border-line bg-bg px-4 py-[11px] text-[11.5px] font-semibold uppercase tracking-[0.04em] text-mut ${c.align === 'n' ? 'text-right' : 'text-left'}`}>{c.header}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((r, i) => (
            <tr
              key={rowKey(r)}
              onClick={onRowClick ? () => onRowClick(r) : undefined}
              style={{ animationDelay: `${Math.min(i, 14) * 50}ms` }}
              className={`row-in transition-colors hover:bg-hov ${onRowClick ? 'cursor-pointer' : ''}`}
            >
              {columns.map((c, ci) => (
                <td key={c.key} className={`${stickyFirst && ci === 0 ? 'sticky left-0 z-[5] min-w-[11rem] bg-surface' : ''} min-h-12 break-words border-b border-line px-4 text-[13.5px] ${c.align === 'n' ? 'text-right tabular-nums' : ''}`}>{c.render(r)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {screen && <Pager p={paging} />}
    </>
  )
}
