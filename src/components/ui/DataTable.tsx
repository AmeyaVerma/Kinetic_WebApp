import { useMemo, type ReactNode } from 'react'
import { EmptyState } from './EmptyState'
import { SkeletonRows } from './Skeleton'
import { Pager, usePaging } from '../list/Pager'
import { ColumnChooser } from '../list/ColumnChooser'
import { useSavedColumns } from '../list/useSavedColumns'

export interface Column<R> {
  key: string
  header: string
  /** 'n' = right-aligned tabular number */
  align?: 'l' | 'n'
  render: (row: R) => ReactNode
  /** The Columns chooser can hide this column. Columns without it always show. */
  optional?: boolean
  /** Starts hidden until the person ticks it in Columns. */
  hiddenByDefault?: boolean
  /** Monospace (booking numbers, containers, BL numbers, amounts). */
  mono?: boolean
  /** Fixed width, e.g. '9rem'. Cells still wrap rather than clip. */
  width?: string
}

/**
 * The shared table (spec section 2): fixed header on the table-header surface, 44 px rows, 12 px text that wraps instead of clipping,
 * row hover, clickable rows. With `screen` set it also pages 15 / 25 / 50 (remembered per screen) and, with `columnsChooser`,
 * shows a Columns button whose choice is saved for the person (saved_filters). `loading` shows placeholder rows at the real height.
 */
export function DataTable<R>({ columns, rows, rowKey, onRowClick, empty, stickyFirst, screen, columnsChooser, loading, toolbar }: {
  columns: Column<R>[]
  rows: R[]
  rowKey: (r: R) => string
  onRowClick?: (r: R) => void
  empty?: { title: string; hint?: string; action?: ReactNode }
  /** Keeps the first column pinned (and fully visible) while the rest scrolls sideways. */
  stickyFirst?: boolean
  /** Names the screen; turns on 15/25/50 paging and the fixed header (the list scrolls inside its own area). */
  screen?: string
  /** Shows the Columns chooser (needs `screen`). */
  columnsChooser?: boolean
  loading?: boolean
  /** Filters or buttons shown left of the Columns button. */
  toolbar?: ReactNode
}) {
  const paging = usePaging(rows, screen ?? 'table')
  const allKeys = useMemo(() => columns.map((c) => c.key), [columns])
  const defaults = useMemo(() => columns.filter((c) => !c.hiddenByDefault).map((c) => c.key), [columns])
  const [visible, setVisible] = useSavedColumns(columnsChooser && screen ? `cols.${screen}` : '', allKeys, defaults)
  const shownCols = columnsChooser && screen ? columns.filter((c) => !c.optional || visible.includes(c.key)) : columns
  const showBar = !!toolbar || (columnsChooser && screen)
  const bar = showBar && (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
      <div className="flex min-w-0 flex-wrap items-center gap-2">{toolbar}</div>
      {columnsChooser && screen && (
        <ColumnChooser columns={columns.filter((c) => c.optional).map((c) => ({ key: c.key, label: c.header }))} visible={visible} onChange={setVisible}
          fixed={columns.filter((c) => !c.optional).map((c) => c.header)} defaults={columns.filter((c) => c.optional && !c.hiddenByDefault).map((c) => c.key)} />
      )}
    </div>
  )
  if (loading) return <>{bar}<SkeletonRows rows={Math.min(paging.size, 8)} cols={Math.min(shownCols.length, 6)} /></>
  if (!rows.length && empty) return <>{bar}<EmptyState {...empty} /></>
  const shown = screen ? paging.pageRows : rows
  return (
    <>
    {bar}
    <div className={`overflow-x-auto ${screen ? 'sd-fit-list' : ''}`}>
      <table className="w-full border-collapse">
        <thead>
          <tr>
            {shownCols.map((c, ci) => (
              <th key={c.key} style={c.width ? { width: c.width } : undefined} className={`${stickyFirst && ci === 0 ? 'sticky left-0 z-30 min-w-[11rem]' : ''} sticky top-0 z-20 border-b border-border bg-surface-head px-4 py-2.5 text-fs-caption font-semibold uppercase tracking-[0.04em] text-text-muted ${c.align === 'n' ? 'text-right' : 'text-left'}`}>{c.header}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((r, i) => (
            <tr
              key={rowKey(r)}
              onClick={onRowClick ? () => onRowClick(r) : undefined}
              style={{ animationDelay: `${Math.min(i, 14) * 30}ms` }}
              className={`row-in transition-colors hover:bg-surface-head ${onRowClick ? 'cursor-pointer' : ''}`}
            >
              {shownCols.map((c, ci) => (
                <td key={c.key} className={`${stickyFirst && ci === 0 ? 'sticky left-0 z-[5] min-w-[11rem] bg-surface' : ''} h-row whitespace-normal break-words border-b border-row-line px-4 py-2 align-middle text-fs-table text-text ${c.mono ? 'font-mono' : ''} ${c.align === 'n' ? 'text-right tabular-nums' : ''}`}>{c.render(r)}</td>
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
