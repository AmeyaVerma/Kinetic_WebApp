import { useExportAll } from '../../lib/exportAll'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Filter, Pencil, Plus, Trash2, X } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { toast } from '../ui/Toast'
import { loadRows, type WbRow, type WbSheet } from './api'
import { useBackState } from '../../lib/backState'

type Sort = { col: number; dir: 1 | -1 } | null
const PAGE = 200

/** dd/mm/yyyy -> sortable number; plain numbers (commas allowed) -> number; else null. */
function sortKey(v: string): number | null {
  const t = v.trim()
  const d = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t)
  if (d) return Number(d[3]) * 10000 + Number(d[2]) * 100 + Number(d[1])
  const n = t.replace(/,/g, '')
  return n !== '' && /^-?\d+(\.\d+)?$/.test(n) ? Number(n) : null
}
function compare(a: string, b: string): number {
  if (a.trim() === '' && b.trim() === '') return 0
  if (a.trim() === '') return 1
  if (b.trim() === '') return -1
  const x = sortKey(a)
  const y = sortKey(b)
  if (x !== null && y !== null) return x - y
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
}

/**
 * One sheet of a workbook, like an Excel tab: every row in order, grouped rows (Excel outline) indented and foldable, sort by any column
 * (a group moves with its top row, so it stays together), a search box and a filter per column, and editing in place: tap a cell to change it,
 * add, insert or delete rows, add, rename or delete columns. Each change is saved as it is made.
 */
export function SheetView({ sheet, initialFilter, onColumns, onEdited }: { sheet: WbSheet; initialFilter?: string; onColumns: (cols: string[]) => void; onEdited: () => void }) {
  const [rows, setRows] = useState<WbRow[] | null>(null)
  const [err, setErr] = useState('')
  const [sort, setSort] = useBackState<Sort>('sheet-view.sort', null)
  const [q, setQ] = useBackState('sheet-view.q', initialFilter ?? '')
  const [showFilters, setShowFilters] = useState(false)
  const [colFilter, setColFilter] = useState<Record<number, string>>({})
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const whole = useExportAll()
  const [limit, setLimit] = useState(PAGE)
  const [edit, setEdit] = useState<{ id: string; col: number; value: string } | null>(null)
  const editRef = useRef<HTMLTextAreaElement>(null)
  const cols = sheet.columns

  const load = useCallback(async () => {
    setRows(null); setErr('')
    const res = await loadRows(sheet.id)
    if (res.error) setErr(res.error)
    setRows(res.rows)
  }, [sheet.id])
  useEffect(() => { void load(); setSort(null); setColFilter({}); setCollapsed(new Set()); setLimit(PAGE) }, [load])
  useEffect(() => { setQ(initialFilter ?? '') }, [initialFilter, sheet.id])
  useEffect(() => { if (edit) editRef.current?.focus() }, [edit?.id, edit?.col]) // eslint-disable-line react-hooks/exhaustive-deps

  // Blocks: a top-level row with the grouped rows under it, so filters and sorting keep a group together.
  const view = useMemo(() => {
    const all = rows ?? []
    const blocks: WbRow[][] = []
    for (const r of all) {
      if (r.level === 0 || blocks.length === 0) blocks.push([r])
      else blocks[blocks.length - 1].push(r)
    }
    const needle = q.trim().toLowerCase()
    const filters = Object.entries(colFilter).filter(([, v]) => v.trim() !== '').map(([k, v]) => [Number(k), v.trim().toLowerCase()] as const)
    const rowHits = (r: WbRow) => (!needle || r.cells.some((c) => (c ?? '').toLowerCase().includes(needle))) && filters.every(([c, v]) => (r.cells[c] ?? '').toLowerCase().includes(v))
    let kept = needle || filters.length ? blocks.filter((b) => b.some(rowHits)) : blocks
    if (sort) {
      const head = (b: WbRow[]) => (b.find((r) => r.level === 0) ?? b[0]).cells[sort.col] ?? ''
      kept = [...kept].sort((a, b) => compare(head(a), head(b)) * sort.dir)
    }
    // fold: a row followed by deeper rows can hide them
    const flat: { row: WbRow; n: number; canFold: boolean }[] = []
    const index = new Map(all.map((r, i) => [r.id, i]))
    for (const b of kept) {
      let hideBelow: number | null = null
      b.forEach((r, i) => {
        if (hideBelow !== null) { if (r.level > hideBelow) return; hideBelow = null }
        const canFold = i + 1 < b.length && b[i + 1].level > r.level
        flat.push({ row: r, n: (index.get(r.id) ?? 0) + 1, canFold })
        if (canFold && collapsed.has(r.id)) hideBelow = r.level
      })
    }
    return { flat, matched: kept.reduce((n, b) => n + b.length, 0) }
  }, [rows, q, colFilter, sort, collapsed])

  const filtered = q.trim() !== '' || Object.values(colFilter).some((v) => v.trim() !== '')
  const grouped = (rows ?? []).some((r) => r.level > 0)

  const saveCell = async () => {
    if (!edit || !rows) return
    const row = rows.find((r) => r.id === edit.id)
    setEdit(null)
    if (!row || (row.cells[edit.col] ?? '') === edit.value) return
    const cells = Array.from({ length: Math.max(cols.length, row.cells.length) }, (_, j) => (j === edit.col ? edit.value : row.cells[j] ?? ''))
    setRows((rs) => (rs ?? []).map((r) => (r.id === row.id ? { ...r, cells } : r)))
    const { error } = await supabase.from('admin_workbook_rows').update({ cells }).eq('id', row.id)
    if (error) { toast(`Not saved: ${error.message}`); void load(); return }
    onEdited()
  }

  const addRow = async (after: WbRow | null) => {
    if (!rows) return
    const ordered = rows
    let pos: number
    let level = 0
    if (after) {
      const i = ordered.findIndex((r) => r.id === after.id)
      const next = ordered[i + 1]
      pos = next ? (after.pos + next.pos) / 2 : after.pos + 1
      level = after.level
    } else pos = (ordered.length ? Math.max(...ordered.map((r) => r.pos)) : 0) + 1
    const { data, error } = await supabase.from('admin_workbook_rows').insert({ sheet_id: sheet.id, workbook_id: sheet.workbook_id, pos, level, cells: cols.map(() => '') }).select('id, pos, level, cells').single()
    if (error) { toast(`Not added: ${error.message}`); return }
    const nr = data as WbRow
    setRows((rs) => [...(rs ?? []), nr].sort((a, b) => a.pos - b.pos))
    if (!after) setLimit((l) => Math.max(l, (rows.length + 1)))
    setEdit({ id: nr.id, col: 0, value: '' })
    onEdited()
  }
  const delRow = async (r: WbRow, n: number) => {
    if (!window.confirm(`Delete row ${n}${r.cells[0] ? ` (${r.cells[0].slice(0, 40)})` : ''}? This cannot be undone.`)) return
    const { error } = await supabase.from('admin_workbook_rows').delete().eq('id', r.id)
    if (error) { toast(`Not deleted: ${error.message}`); return }
    setRows((rs) => (rs ?? []).filter((x) => x.id !== r.id))
    onEdited()
  }

  const setColumns = async (next: string[]) => {
    const { error } = await supabase.from('admin_workbook_sheets').update({ columns: next }).eq('id', sheet.id)
    if (error) { toast(`Not saved: ${error.message}`); return false }
    onColumns(next); onEdited(); return true
  }
  const addCol = async () => {
    const name = window.prompt('Name of the new column', `Column ${cols.length + 1}`)?.trim()
    if (name) await setColumns([...cols, name])
  }
  const renameCol = async (j: number) => {
    const name = window.prompt('Column name', cols[j])?.trim()
    if (name && name !== cols[j]) await setColumns(cols.map((c, k) => (k === j ? name : c)))
  }
  const delCol = async (j: number) => {
    if (!window.confirm(`Delete the column "${cols[j]}" and its values in every row? This cannot be undone.`)) return
    const { error } = await supabase.rpc('admin_workbook_drop_column', { p_sheet: sheet.id, p_index: j })
    if (error) { toast(`Not deleted: ${error.message}`); return }
    onColumns(cols.filter((_, k) => k !== j))
    setRows((rs) => (rs ?? []).map((r) => ({ ...r, cells: r.cells.filter((_, k) => k !== j) })))
    if (sort?.col === j) setSort(null)
    setColFilter({})
    onEdited()
  }
  const firstRowAsHeader = async () => {
    const first = rows?.[0]
    if (!first || !window.confirm('Use row 1 as the column names? Row 1 is then removed from the rows.')) return
    const next = cols.map((c, j) => (first.cells[j] ?? '').trim() || c)
    if (!(await setColumns(next))) return
    await supabase.from('admin_workbook_rows').delete().eq('id', first.id)
    setRows((rs) => (rs ?? []).filter((r) => r.id !== first.id))
  }

  const cycleSort = (j: number) => setSort((s) => (!s || s.col !== j ? { col: j, dir: 1 } : s.dir === 1 ? { col: j, dir: -1 } : null))
  const shown = view.flat.slice(0, whole ? view.flat.length : limit)

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[180px] flex-1 sm:max-w-xs">
          <input value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE) }} placeholder="Search this sheet" className="w-full rounded-input border border-line bg-surface px-2.5 py-1.5 pr-7 text-[13px] text-heading outline-none focus:border-acc" />
          {q && <button type="button" onClick={() => setQ('')} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted" aria-label="Clear search"><X size={13} /></button>}
        </div>
        <button type="button" onClick={() => setShowFilters((v) => !v)} className={`flex items-center gap-1 rounded-btn border px-2.5 py-1 text-[12px] font-medium ${showFilters ? 'border-acc text-acc' : 'border-line text-body hover:bg-surface-2'}`}><Filter size={12} /> Column filters</button>
        {(filtered || sort) && <button type="button" onClick={() => { setQ(''); setColFilter({}); setSort(null) }} className="text-[12px] text-link">Clear sort and filters</button>}
        <span className="flex-1" />
        <span className="text-[11px] text-muted">{rows ? (filtered ? `${view.matched} of ${rows.length} rows` : `${rows.length} rows`) : ''}{sort ? ` · sorted by ${cols[sort.col] ?? ''}` : ''}</span>
      </div>
      {grouped && sort && <p className="mb-2 text-[11px] text-muted">Grouped rows move with the row above them, so each group stays together.</p>}
      {err && <p className="mb-2 text-[12px] text-er">{err}</p>}

      <div className="max-h-[65vh] overflow-auto rounded-card border border-line">
        <table className="min-w-full border-collapse text-[13px]">
          <thead className="sticky top-0 z-[1] bg-surface-head">
            <tr>
              <th className="sticky left-0 z-[2] w-14 border-b border-line bg-surface-head px-2 py-1.5 text-right text-[11px] font-normal text-muted">#</th>
              {cols.map((c, j) => (
                <th key={j} className="group border-b border-l border-line px-2 py-1.5 text-left align-bottom">
                  <div className="flex min-w-[120px] items-center gap-1">
                    <button type="button" onClick={() => cycleSort(j)} className="flex min-w-0 flex-1 items-center gap-1 text-left text-[11px] font-semibold uppercase tracking-wide text-heading" title="Sort by this column">
                      <span className="truncate">{c}</span>
                      {sort?.col === j && (sort.dir === 1 ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                    </button>
                    <button type="button" onClick={() => void renameCol(j)} className="text-muted opacity-60 hover:text-heading group-hover:opacity-100" aria-label={`Rename ${c}`}><Pencil size={11} /></button>
                    <button type="button" onClick={() => void delCol(j)} className="text-muted opacity-60 hover:text-er group-hover:opacity-100" aria-label={`Delete ${c}`}><Trash2 size={11} /></button>
                  </div>
                  {showFilters && (
                    <input value={colFilter[j] ?? ''} onChange={(e) => { setColFilter((f) => ({ ...f, [j]: e.target.value })); setLimit(PAGE) }} placeholder="Filter" className="mt-1 w-full rounded-input border border-line bg-surface px-1.5 py-0.5 text-[11px] font-normal text-heading outline-none focus:border-acc" />
                  )}
                </th>
              ))}
              <th className="border-b border-l border-line px-2 py-1.5"><button type="button" onClick={() => void addCol()} className="flex items-center gap-1 whitespace-nowrap text-[11px] font-semibold text-link"><Plus size={11} /> Column</button></th>
            </tr>
          </thead>
          <tbody>
            {rows === null ? <tr><td colSpan={cols.length + 2} className="px-3 py-6 text-center text-muted">Loading rows…</td></tr>
              : shown.length === 0 ? <tr><td colSpan={cols.length + 2} className="px-3 py-6 text-center text-muted">{rows.length ? 'No row matches.' : 'No rows yet.'}</td></tr>
                : shown.map(({ row: r, n, canFold }) => (
                  <tr key={r.id} className="group/row odd:bg-surface even:bg-surface-2/40">
                    <td className="sticky left-0 z-[1] whitespace-nowrap border-b border-line bg-inherit px-1.5 py-1 text-right text-[11px] text-muted">
                      <span className="inline-flex items-center gap-1">
                        <button type="button" onClick={() => void addRow(r)} className="hover:text-link sm:opacity-0 sm:group-hover/row:opacity-100 sm:focus:opacity-100" aria-label={`Insert a row below row ${n}`} title="Insert a row below"><Plus size={11} /></button>
                        <button type="button" onClick={() => void delRow(r, n)} className="hover:text-er sm:opacity-0 sm:group-hover/row:opacity-100 sm:focus:opacity-100" aria-label={`Delete row ${n}`} title="Delete this row"><Trash2 size={11} /></button>
                        {n}
                      </span>
                    </td>
                    {cols.map((_, j) => {
                      const v = r.cells[j] ?? ''
                      const isEdit = edit?.id === r.id && edit.col === j
                      return (
                        <td key={j} className="border-b border-l border-line p-0 align-top">
                          {isEdit ? (
                            <textarea ref={editRef} rows={Math.min(6, Math.max(1, edit.value.split('\n').length))} value={edit.value} onChange={(e) => setEdit({ ...edit, value: e.target.value })}
                              onBlur={() => void saveCell()} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void saveCell() } if (e.key === 'Escape') setEdit(null) }}
                              className="block w-full min-w-[160px] resize-y bg-surface px-2 py-1 text-[13px] text-heading outline outline-2 outline-acc" />
                          ) : (
                            <button type="button" onClick={() => setEdit({ id: r.id, col: j, value: v })} title={v.length > 40 ? v : undefined}
                              className="block w-full min-w-[120px] max-w-[320px] truncate px-2 py-1 text-left text-body hover:bg-surface-2" style={j === 0 && r.level > 0 ? { paddingLeft: 8 + r.level * 14 } : undefined}>
                              {j === 0 && canFold && (
                                <span role="button" tabIndex={0} aria-label={collapsed.has(r.id) ? 'Show the grouped rows' : 'Hide the grouped rows'}
                                  onClick={(e) => { e.stopPropagation(); setCollapsed((s) => { const x = new Set(s); if (x.has(r.id)) x.delete(r.id); else x.add(r.id); return x }) }}
                                  onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); e.preventDefault(); setCollapsed((s) => { const x = new Set(s); if (x.has(r.id)) x.delete(r.id); else x.add(r.id); return x }) } }}
                                  className="mr-1 inline-flex align-[-2px] text-muted hover:text-heading">
                                  {collapsed.has(r.id) ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                                </span>
                              )}
                              {v || <span className="text-transparent">.</span>}
                            </button>
                          )}
                        </td>
                      )
                    })}
                    <td className="border-b border-l border-line" />
                  </tr>
                ))}
          </tbody>
        </table>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => void addRow(null)} disabled={!rows} className="flex items-center gap-1 rounded-btn border border-line px-2.5 py-1 text-[12px] font-medium text-link hover:bg-surface-2 disabled:opacity-40"><Plus size={12} /> Add row</button>
        {rows && rows.length > 0 && <button type="button" onClick={() => void firstRowAsHeader()} className="rounded-btn border border-line px-2.5 py-1 text-[12px] font-medium text-body hover:bg-surface-2">Use row 1 as column names</button>}
        <span className="flex-1" />
        {view.flat.length > limit && <button type="button" onClick={() => setLimit((l) => l + PAGE * 5)} className="text-[12px] font-medium text-link">Show more ({view.flat.length - limit} more)</button>}
      </div>
    </div>
  )
}
