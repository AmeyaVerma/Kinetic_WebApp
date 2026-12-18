import { Plus } from 'lucide-react'

export type SheetData = { columns: string[]; rows: string[][] }

/** A plain editable table: type in any cell, add a row, add a column, rename a column. Used by the personal page and the Admin database page. */
export function SheetGrid({ value, onChange, readOnly }: { value: SheetData; onChange: (v: SheetData) => void; readOnly?: boolean }) {
  const { columns, rows } = value
  const setCell = (r: number, c: number, v: string) => onChange({ columns, rows: rows.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row)) })
  const setCol = (c: number, v: string) => onChange({ columns: columns.map((x, j) => (j === c ? v : x)), rows })
  const addRow = () => onChange({ columns, rows: [...rows, columns.map(() => '')] })
  const addCol = () => onChange({ columns: [...columns, `Column ${columns.length + 1}`], rows: rows.map((r) => [...r, '']) })
  return (
    <div>
      <div className="max-h-[60vh] overflow-auto rounded-card border border-line">
        <table className="min-w-full border-collapse text-[13px]">
          <thead className="sticky top-0 z-[1] border-b-2 border-line bg-surface-head">
            <tr>
              <th className="w-10 border-b border-line px-2 py-1.5 text-right text-[11px] font-normal text-muted">#</th>
              {columns.map((c, j) => (
                <th key={j} className="border-b border-l border-line p-0">
                  <input disabled={readOnly} value={c} onChange={(e) => setCol(j, e.target.value)} aria-label={`Column ${j + 1} name`} placeholder={`Column ${j + 1}`} title={readOnly ? undefined : 'Click to rename this column'} className="w-full min-w-[120px] bg-transparent px-2 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-heading outline-none placeholder:text-muted focus:bg-surface" />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i} className="odd:bg-surface">
                <td className="border-b border-line px-2 py-1 text-right text-[11px] text-muted">{i + 1}</td>
                {columns.map((_, j) => (
                  <td key={j} className="border-b border-l border-line p-0">
                    <input disabled={readOnly} value={row[j] ?? ''} onChange={(e) => setCell(i, j, e.target.value)} className="w-full min-w-[120px] bg-transparent px-2 py-1 outline-none focus:bg-surface-2" />
                  </td>
                ))}
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={columns.length + 1} className="px-3 py-6 text-center text-muted">No rows yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {!readOnly && (
        <div className="mt-2 flex gap-2">
          <button type="button" onClick={addRow} className="flex items-center gap-1 rounded-btn border border-line px-2.5 py-1 text-[12px] font-medium text-link hover:bg-surface-2"><Plus size={12} /> Add row</button>
          <button type="button" onClick={addCol} className="flex items-center gap-1 rounded-btn border border-line px-2.5 py-1 text-[12px] font-medium text-link hover:bg-surface-2"><Plus size={12} /> Add column</button>
        </div>
      )}
    </div>
  )
}

/** First sheet of an .xlsx file as columns (first row) and rows of text. */
export async function readXlsx(file: File): Promise<SheetData> {
  const { readSheet } = await import('read-excel-file/browser')
  const raw = (await readSheet(file)) as unknown[][]
  const width = Math.max(1, ...raw.map((r) => r.length))
  const txt = (v: unknown) => (v == null ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v))
  const head = raw[0] ?? []
  const columns = Array.from({ length: width }, (_, j) => txt(head[j]).trim() || `Column ${j + 1}`)
  const rows = raw.slice(1).map((r) => Array.from({ length: width }, (_, j) => txt(r[j]))).filter((r) => r.some((x) => x !== ''))
  return { columns, rows }
}
