import { useMemo, type MouseEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { SaveView, useViewCount } from '../list/SaveView'
import { useBackState } from '../../lib/backState'
import { EmptyState } from './EmptyState'
import type { EmptyArtKind } from './Moments'
import { SkeletonRows } from './Skeleton'
import { Pager, usePaging } from '../list/Pager'
import { ColumnChooser } from '../list/ColumnChooser'
import { useSavedColumns } from '../list/useSavedColumns'
import { openCellEditor, CELL_OPEN_CLASS } from '../../lib/cellOpen'
import { rowKeys } from '../../lib/tabArrows'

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
  /** Makes the header clickable to sort by this value; an arrow shows the current direction (Siddharth 54). Empty values sort last. */
  sortValue?: (row: R) => string | number | null | undefined
  /** The whole cell opens the editor inside it (marked data-cell-open) instead of the row's booking (Siddharth 18 Dec, Remarks). */
  cellOpens?: boolean
  /** kr/124: the column names in the page's Excel and PDF, one for each line of the cell ("Booking date" over "Booking no."). Without it the cell is one column under `header`. */
  exportAs?: string[]
  /** Stays at the right edge while a list wider than the screen slides under it (styles/keep-column.css). */
  keep?: boolean
}

type Sort = { key: string; dir: 'asc' | 'desc' } | null

function sortRows<R>(rows: R[], col: Column<R> | undefined, dir: 'asc' | 'desc'): R[] {
  if (!col?.sortValue) return rows
  const get = col.sortValue
  const sign = dir === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    const x = get(a), y = get(b)
    const ex = x === null || x === undefined || x === '', ey = y === null || y === undefined || y === ''
    if (ex || ey) return ex === ey ? 0 : ex ? 1 : -1
    if (typeof x === 'number' && typeof y === 'number') return (x - y) * sign
    return String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' }) * sign
  })
}

/** A press on a link that a cell holds: the link opens its page, so the row must not open one too (two steps made Back need two presses). */
const ownLink = (e: MouseEvent) => !!(e.target as HTMLElement).closest?.('a[href]:not([data-row-link])')

/**
 * The first cell of a row that opens something: a real link, so the keyboard reaches it, Enter opens it and the browser's own "open in a new tab" works.
 * It looks like the plain cell. A plain press does what a press on the row does (once); with Ctrl, Cmd, Shift or the middle button only the browser acts.
 */
function RowLink({ href, label, row, children }: { href: string; label?: string; row: boolean; children: ReactNode }) {
  const navigate = useNavigate()
  const press = (e: MouseEvent) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) { e.stopPropagation(); return }
    e.preventDefault()
    if (!row) navigate(href)
  }
  return <a href={href} aria-label={label} draggable={false} data-row-link onClick={press} className="block text-inherit no-underline">{children}</a>
}

/**
 * The shared table (spec section 2): fixed header on the table-header surface, 44 px rows, 12 px text that wraps instead of clipping,
 * row hover, clickable rows. With `screen` set it also pages 15 / 25 / 50 (remembered per screen) and, with `columnsChooser`,
 * shows a Columns button whose choice is saved for the person (saved_filters). `loading` shows placeholder rows at the real height.
 */
export function DataTable<R>({ columns, rows: inRows, rowKey, onRowClick, rowHref, rowLabel, empty, stickyFirst, screen, columnsChooser, loading, toolbar, toolbarEnd, pageSize, initialSort, phoneCards, phoneCard }: {
  columns: Column<R>[]
  rows: R[]
  rowKey: (r: R) => string
  onRowClick?: (r: R) => void
  /** Where the row opens. Its first cell becomes a real link there (same look), on the table and on the phone card. Not for a first cell that holds a button or link of its own. */
  rowHref?: (r: R) => string | undefined
  /** What a screen reader says for that link, e.g. "Open KLF2627000001". Without it, it reads the cell. */
  rowLabel?: (r: R) => string
  empty?: { title: string; hint?: string; action?: ReactNode; art?: EmptyArtKind }
  /** Keeps the first column pinned (and fully visible) while the rest scrolls sideways. */
  stickyFirst?: boolean
  /** Names the screen; turns on 15/25/50 paging and the fixed header (the list scrolls inside its own area). */
  screen?: string
  /** Shows the Columns chooser (needs `screen`). */
  columnsChooser?: boolean
  loading?: boolean
  /** Filters or buttons shown left of the Columns button. */
  toolbar?: ReactNode
  /** Shown at the right end of the bar, after the Columns button (for example a "Clear all" link). */
  toolbarEnd?: ReactNode
  /** Rows a page starts on (15 unless a list asks for more). */
  pageSize?: number
  /** Which sortable column the arrow starts on, when the rows already come in that order. */
  initialSort?: Sort
  /** Mobile pass (20 Dec): on a phone each row shows as a card (first column as its title, the next visible columns as label and value)
   *  instead of a wide table that scrolls sideways. Desktop keeps the table. */
  phoneCards?: boolean
  /** With `phoneCards`: the list's own layout for one row on a phone, each in its own box with a gap between, instead of the label and value grid. */
  phoneCard?: (r: R) => ReactNode
}) {
  // Siddharth (21 Dec): a named list keeps its sort arrow on Back
  const [sort, setSort] = useBackState<Sort>(screen ? `sort.${screen}` : '', initialSort ?? null)
  const sortCol = sort ? columns.find((c) => c.key === sort.key) : undefined
  const rows = useMemo(() => (sort && sortCol ? sortRows(inRows, sortCol, sort.dir) : inRows), [inRows, sort, sortCol])
  const toggleSort = (key: string) => setSort((s) => (s?.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }))
  const paging = usePaging(rows, screen ?? 'table', pageSize)
  const allKeys = useMemo(() => columns.map((c) => c.key), [columns])
  const defaults = useMemo(() => columns.filter((c) => !c.hiddenByDefault).map((c) => c.key), [columns])
  const [visible, setVisible] = useSavedColumns(columnsChooser && screen ? `cols.${screen}` : '', allKeys, defaults)
  const shownCols = columnsChooser && screen ? columns.filter((c) => !c.optional || visible.includes(c.key)) : columns
  const showBar = !!toolbar || !!toolbarEnd || (columnsChooser && screen)
  // My Views: the list's own bar carries the star, and says how many rows it holds
  const starred = !!screen && !!toolbar
  useViewCount(loading ? null : inRows.length, starred)
  const bar = showBar && (
    <div className="dt-bar flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
      {/* phone (Siddharth, 22 Dec: the View box ran past the card): a labelled box shrinks to the card instead of keeping its longest option's width */}
      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 max-md:[&>label]:min-w-0 max-md:[&>label]:max-w-full max-md:[&_select]:min-w-0 max-md:[&_select]:max-w-full max-md:[&_select]:text-ellipsis max-md:[&>[role=tablist]]:max-w-full max-md:[&>[role=tablist]]:flex-wrap">{toolbar}{starred && <SaveView bar />}</div>
      {(toolbarEnd || (columnsChooser && screen)) && <div className="ml-auto flex shrink-0 items-center gap-3">
        {columnsChooser && screen && (
          <span className={phoneCard ? 'max-md:hidden' : 'contents'}><ColumnChooser columns={columns.filter((c) => c.optional).map((c) => ({ key: c.key, label: c.header }))} visible={visible} onChange={setVisible}
            fixed={columns.filter((c) => !c.optional).map((c) => c.header)} defaults={columns.filter((c) => c.optional && !c.hiddenByDefault).map((c) => c.key)} /></span>
        )}
        {toolbarEnd}
      </div>}
    </div>
  )
  if (loading) return <>{bar}<SkeletonRows rows={Math.min(paging.size, 8)} cols={Math.min(shownCols.length, 6)} /></>
  if (!rows.length && empty) return <>{bar}<EmptyState {...empty} /></>
  const shown = screen ? paging.pageRows : rows
  const first = (r: R, c: Column<R>) => {
    const to = rowHref?.(r)
    return to ? <RowLink href={to} label={rowLabel?.(r)} row={!!onRowClick}>{c.render(r)}</RowLink> : c.render(r)
  }
  return (
    <>
    {bar}
    {phoneCards && phoneCard && (
      <ul data-no-export className="space-y-2.5 md:hidden" data-testid="phone-cards">
        {shown.map((r) => <li key={rowKey(r)} className="rounded-card border border-border bg-surface px-3.5 py-3 shadow-card">{phoneCard(r)}</li>)}
      </ul>
    )}
    {phoneCards && !phoneCard && (
      <ul data-no-export className="divide-y divide-row-line md:hidden" data-testid="phone-cards">
        {shown.map((r) => {
          const [head, ...rest] = shownCols
          return (
            <li key={rowKey(r)} className={`px-4 py-3 ${onRowClick ? 'cursor-pointer active:bg-surface-head' : ''}`} onClick={onRowClick ? (e) => { if (!ownLink(e)) onRowClick(r) } : undefined}>
              {head && <div className={`text-[14px] font-semibold text-text ${head.mono ? 'font-mono' : ''}`}>{first(r, head)}</div>}
              <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1.5">
                {rest.slice(0, 8).filter((c) => !c.cellOpens).map((c) => (
                  <div key={c.key} className="min-w-0">
                    <dt className="text-[11px] uppercase tracking-[0.04em] text-text-muted">{c.header}</dt>
                    <dd className={`break-words text-[13px] text-text ${c.mono ? 'font-mono' : ''}`}>{c.render(r)}</dd>
                  </div>
                ))}
              </dl>
            </li>
          )
        })}
      </ul>
    )}
    <div data-export-table className={`overflow-x-auto ${screen ? 'sd-fit-list' : ''} ${phoneCards ? 'max-md:hidden' : ''}`}>
      <table className="w-full border-collapse">
        <thead>
          <tr>
            {shownCols.map((c, ci) => (
              <th key={c.key} data-export-as={c.exportAs?.join('|')} style={c.width ? { width: c.width } : undefined} aria-sort={sort?.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                className={`${stickyFirst && ci === 0 ? 'sticky left-0 z-30 min-w-[11rem]' : ''} ${c.keep ? 'dt-keep' : ''} sticky top-0 z-20 border-b border-border bg-surface-head px-4 py-2.5 text-fs-caption font-semibold uppercase tracking-[0.04em] text-text-muted ${c.align === 'n' ? 'text-right' : 'text-left'}`}>
                {c.sortValue ? (
                  <button type="button" onClick={() => toggleSort(c.key)} title={`Sort by ${c.header}`}
                    className={`inline-flex items-center gap-1 uppercase tracking-[0.04em] hover:text-text ${sort?.key === c.key ? 'text-text' : ''}`}>
                    {c.header}
                    <span aria-hidden className={sort?.key === c.key ? '' : 'opacity-30'}>{sort?.key === c.key && sort.dir === 'desc' ? '▼' : '▲'}</span>
                  </button>
                ) : c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((r, i) => (
            <tr
              key={rowKey(r)}
              onClick={onRowClick ? (e) => { if (!ownLink(e)) onRowClick(r) } : undefined} {...rowKeys(onRowClick && !rowHref?.(r) ? () => onRowClick(r) : undefined)}
              style={{ animationDelay: `${Math.min(i, 14) * 30}ms` }}
              className={`row-in transition-colors hover:bg-surface-head ${onRowClick ? 'cursor-pointer' : ''}`}
            >
              {shownCols.map((c, ci) => (
                <td key={c.key} className={`${stickyFirst && ci === 0 ? 'sticky left-0 z-[5] min-w-[11rem] bg-surface' : ''} ${c.keep ? 'dt-keep' : ''} h-row whitespace-normal break-words border-b border-row-line px-4 py-2 align-middle text-fs-table text-text ${c.mono ? 'font-mono' : ''} ${c.align === 'n' ? 'text-right tabular-nums' : ''} ${c.cellOpens ? CELL_OPEN_CLASS : ''}`} onClick={c.cellOpens ? openCellEditor : undefined}>{ci === 0 ? first(r, c) : c.render(r)}</td>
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
