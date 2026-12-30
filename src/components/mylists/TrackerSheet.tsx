import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Lock, Pencil, Plus, Search } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { DeleteButton } from '../ui/DeleteButton'
import { Skeleton } from '../ui/Skeleton'
import { toastError } from '../ui/Toast'
import { MasterExcelButton } from '../masters/MasterExcelButton'
import { useFresh } from './useFresh'
import { addRow, dropRow, loadRows, saveCell, saveColumn, type MyList, type Row, type Shared } from '../../lib/myLists'

const PAGE = 100

/** One sheet of the Tracker: find, type in any cell (saved when the box is left), add rows and columns, take it back as Excel. */
export function TrackerSheet({ list, tone, shared, onRename, onDelete, onList }: { list: MyList; tone: number; shared: Shared[]; onRename: () => void; onDelete: () => Promise<string | null>; onList: (l: MyList) => void }) {
  const [rows, setRows] = useState<Row[] | null>(null), [q, setQ] = useState(''), [page, setPage] = useState(0), [err, setErr] = useState('')
  const columns = useMemo(() => list.columns ?? [], [list.columns])
  const table = useRef<HTMLDivElement>(null), ticket = useRef(0), saving = useRef(0)
  const read = useCallback(async () => { const t = ++ticket.current, r = await loadRows(list.id); if (t === ticket.current && !saving.current) { setErr(r.error?.message ?? ''); if (!r.error) setRows(r.data) } }, [list.id])
  useEffect(() => { const t = ticket; void read(); return () => { t.current++ } }, [read])
  // what the other person typed comes in by itself, never while a cell is being typed in
  useFresh(!!shared.length, () => { if (!table.current?.contains(document.activeElement)) void read() })
  const own = list.own_columns ?? [], other = shared[0]
  const found = useMemo(() => { const w = q.toLowerCase().split(/\s+/).filter(Boolean); return (rows ?? []).filter((r) => w.every((x) => [...r.cells, ...Object.values(r.theirs ?? {})].join(' ').toLowerCase().includes(x))) }, [rows, q])
  // a column as wide as its words, within limits
  const wide = useMemo(() => columns.map((c, j) => Math.min(300, Math.max(84, 26 + 7.4 * Math.max(c.length, ...(rows ?? []).slice(0, 200).map((r) => (r.cells[j] ?? '').length))))), [columns, rows])
  const pages = Math.max(1, Math.ceil(found.length / PAGE)), at = Math.min(page, pages - 1)
  const type = async (r: Row, j: number, v: string) => {
    if ((r.cells[j] ?? '') === v) return
    const cells = Array.from({ length: Math.max(columns.length, r.cells.length) }, (_, k) => (k === j ? v : (r.cells[k] ?? '')))
    setRows((x) => (x ?? []).map((y) => (y.id === r.id ? { ...y, cells } : y)))
    saving.current++; ticket.current++
    const bad = await saveCell(r.id, j, v)
    saving.current--
    if (bad) { toastError(`Not saved: ${bad}`); setRows((x) => (x ?? []).map((y) => (y.id === r.id ? r : y))) }
  }
  const head = async (j: number, name: string) => { const r = await saveColumn(list.id, j, name); if (r.error || !r.list) { toastError(`Not saved: ${r.error}`); return } onList(r.list); await read() }
  const more = async () => {
    const r = await addRow(list.id, Math.max(0, ...(rows ?? []).map((x) => x.pos)) + 1, columns.map(() => ''))
    if (r.error || !r.row) { toastError(r.error ?? 'Not added.'); return }
    const next = [...(rows ?? []), r.row]
    setQ(''); setRows(next); setPage(Math.floor((next.length - 1) / PAGE))
    setTimeout(() => document.querySelector<HTMLInputElement>(`[data-row="${r.row!.id}"] input`)?.focus(), 60)
  }
  return (
    <Card className={`mls-c${tone} min-w-0 overflow-hidden`} data-testid="tracker-sheet">
      <div className="flex flex-wrap items-center gap-2 px-4 pb-3 pt-3.5">
        <span className="mls-dot h-3 w-3 rounded-full" aria-hidden="true" /><h2 className="text-[16px] font-semibold text-text">{list.name}</h2>
        <button type="button" onClick={onRename} aria-label={`Rename ${list.name}`} title="Rename" className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-btn text-text-muted hover:bg-surface-head hover:text-text"><Pencil size={15} aria-hidden="true" /></button>
        <DeleteButton what={list.name} onConfirm={onDelete} />
        <span className="relative ml-auto w-full sm:w-60"><Search size={15} className="pointer-events-none absolute left-3 top-1/2 z-[1] -translate-y-1/2 text-text-muted" aria-hidden="true" /><input value={q} onChange={(e) => { setQ(e.target.value); setPage(0) }} aria-label="Find in this sheet" placeholder="Find in this sheet" className="w-full rounded-btn border border-line bg-surface py-1.5 pl-9 pr-3 text-fs-body text-text" /></span>
        {!!rows?.length && <MasterExcelButton title={list.name} label="Excel" headers={columns} rows={() => found.map((r) => columns.map((_, j) => r.cells[j] ?? ''))} />}
      </div>
      {list.heading && <p className="whitespace-pre-line px-4 pb-3 text-fs-body font-medium text-text">{list.heading}</p>}
      {err && <p role="alert" className="px-4 pb-3 text-fs-body text-danger">{err}</p>}
      {!rows ? <div className="space-y-2 p-4"><Skeleton className="h-5 w-full" /><Skeleton className="h-5 w-full" /><Skeleton className="h-5 w-3/4" /></div> : (
        <div ref={table} className="mls-grid max-h-[62vh] overflow-auto border-y border-border">
          <table className="border-collapse text-fs-body" style={{ width: Math.round(wide.reduce((a, b) => a + b, 92)), minWidth: '100%', tableLayout: 'fixed' }}>
            <colgroup><col style={{ width: 46 }} />{wide.map((w, j) => <col key={j} style={{ width: w }} />)}<col style={{ width: 46 }} /></colgroup>
            <thead><tr><th className="px-2 text-right text-fs-caption font-normal text-text-muted">No.</th>
              {columns.map((c, j) => <th key={`${j}-${c}`} className="relative border-l border-border p-0">{!!own[j] && !!other && <Lock size={12} className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-text-muted" aria-hidden="true" />}<input defaultValue={c} title={own[j] && other ? `${c}: ${own[j] === 'remark' && other.reads_mine ? `${other.name} can read yours, not change them` : 'only you see what you type here'}` : c} aria-label={`Name of column ${j + 1}`} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== c) void head(j, v); else e.target.value = c }} className="w-full px-2.5 py-2 font-semibold text-text" /></th>)}
              <th className="p-0"><button type="button" onClick={() => void head(columns.length, `Column ${columns.length + 1}`)} aria-label="Add a column" title="Add a column" className="flex h-9 w-full items-center justify-center text-accent hover:bg-surface-head"><Plus size={16} aria-hidden="true" /></button></th></tr></thead>
            <tbody>{found.slice(at * PAGE, (at + 1) * PAGE).map((r, i) => (
              <tr key={r.id} data-row={r.id} className="border-t border-row-line">
                <td className="px-2 text-right text-fs-caption text-text-muted">{at * PAGE + i + 1}</td>
                {columns.map((c, j) => <td key={j} className="border-l border-row-line p-0"><input key={r.cells[j] ?? ''} defaultValue={r.cells[j] ?? ''} title={r.cells[j] || undefined} aria-label={`${c}, row ${at * PAGE + i + 1}`} onBlur={(e) => void type(r, j, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} className="w-full px-2.5 py-1.5 text-text" />{r.theirs?.[j] && <p className="mls-theirs px-2.5 pb-1.5 text-fs-table text-text-muted" title={`${other?.name ?? ''}: ${r.theirs[j]}`}><b className="font-semibold">{other?.name}:</b> {r.theirs[j]}</p>}</td>)}
                <td className="p-0 text-center"><DeleteButton what={`row ${at * PAGE + i + 1}`} onConfirm={async () => { const e = await dropRow(r.id); if (!e) setRows((x) => (x ?? []).filter((y) => y.id !== r.id)); return e }} /></td>
              </tr>))}
              {!found.length && <tr><td colSpan={columns.length + 2} className="px-4 py-8 text-center text-text-muted">{rows.length ? 'Nothing matches.' : 'No rows yet.'}</td></tr>}
            </tbody>
          </table>
        </div>)}
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <Button size="sm" variant="secondary" disabled={!rows} onClick={more}><Plus size={14} aria-hidden="true" /> Add row</Button>
        <span className="text-fs-table text-text-muted">{found.length} {found.length === 1 ? 'row' : 'rows'}{q ? ` of ${rows?.length ?? 0}` : ''}</span>
        {pages > 1 && <span className="ml-auto flex items-center gap-2 text-fs-table text-text"><Button size="sm" variant="secondary" disabled={!at} onClick={() => setPage(at - 1)}>Previous</Button>Page {at + 1} of {pages}<Button size="sm" variant="secondary" disabled={at >= pages - 1} onClick={() => setPage(at + 1)}>Next</Button></span>}
      </div>
    </Card>
  )
}
