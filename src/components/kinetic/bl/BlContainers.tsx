import { useId, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { Trash2 } from 'lucide-react'
import type { BlBox } from '../../../lib/pdf/klBlEdits'
import { boxNoWarning, boxProblems, boxTotals, cleanType, countText, mergeBoxes, numOf, parseBoxes, weightText } from '../../../lib/pdf/klBlChecks'
import type { BlDraft } from './useBlDraft'
import { BlPop, ConflictNote } from './parts'

const COLS: { k: keyof BlBox; label: string; w: string }[] = [{ k: 'no', label: 'Container', w: '27%' }, { k: 'sizeType', label: 'Type', w: '13%' }, { k: 'seal', label: 'Seal', w: '21%' }, { k: 'gross', label: 'Gross kg', w: '20%' }, { k: 'pkgs', label: 'Packages', w: '14%' }]
const EMPTY: BlBox = { no: '', sizeType: '', seal: '', gross: '', pkgs: '' }
const TIDY: Record<keyof BlBox, (v: string) => string> = {
  no: (v) => v.replace(/[\s-]/g, '').toUpperCase(), sizeType: cleanType, seal: (v) => v.trim().toUpperCase(),
  gross: (v) => { const n = numOf(v); return n ? n.toFixed(3) : v.trim() }, pkgs: (v) => { const n = numOf(v); return n ? String(n) : v.trim() },
}

/** The BL's containers: typed, added, or pasted from Excel, also when the booking has none. Enter and the arrow keys go up and down a column. */
export function BlContainers({ d, from, locked }: { d: BlDraft; from: BlBox[]; locked: boolean }) {
  const uid = useId(), rows = d.draft.boxes ?? from, typed = d.draft.boxes !== undefined
  const [pasting, setPasting] = useState(false), [text, setText] = useState(''), [say, setSay] = useState('')
  const put = (next: BlBox[]) => d.set('boxes', JSON.stringify(next) === JSON.stringify(from) ? undefined : next)
  const edit = (i: number, k: keyof BlBox, v: string) => put(rows.map((b, j) => (j === i ? { ...b, [k]: v } : b)))
  const cell = (i: number, k: string) => document.getElementById(`${uid}${i}${k}`) as HTMLInputElement | null
  const add = () => { put([...rows, { ...EMPTY }]); setTimeout(() => cell(rows.length, 'no')?.focus(), 0) }
  const remove = (i: number) => { put(rows.filter((_, j) => j !== i)); setSay('Container taken off this BL.'); setTimeout(() => (cell(Math.min(i, rows.length - 2), 'no') ?? document.getElementById(`${uid}add`))?.focus(), 0) }
  const key = (e: KeyboardEvent<HTMLInputElement>, i: number, k: string) => {
    const to = e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowDown' || e.key === 'Enter' ? i + 1 : null
    if (to === null) return
    e.preventDefault(); const c = cell(to, k); c?.focus(); c?.select()
  }
  const take = (list: BlBox[]) => { const next = mergeBoxes(rows, list); put(next); setSay(`${list.length} container${list.length === 1 ? '' : 's'} put on this BL.`) }
  // a block copied from Excel and pasted straight into the table
  const paste = (e: ClipboardEvent) => { const t = e.clipboardData.getData('text'); if (locked || !/[\t\n]/.test(t.trim())) return; const list = parseBoxes(t); if (list.length) { e.preventDefault(); take(list) } }
  const total = boxTotals(rows), bad = boxProblems(rows), found = parseBoxes(text), known = new Set(rows.map((b) => b.no))

  return (
    <div>
      {rows.length > 0 ? (
        <table className="blm-boxes" onPaste={paste}>
          <caption className="sr-only">Containers on this BL</caption>
          <thead><tr>{COLS.map((c) => <th key={c.k} scope="col" style={{ width: c.w }}>{c.label}</th>)}{!locked && <th scope="col" style={{ width: 40 }}><span className="sr-only">Take off</span></th>}</tr></thead>
          <tbody>{rows.map((b, i) => {
            const why = locked ? null : bad.rows[i], digit = !locked && b.no.trim() ? boxNoWarning(b.no) : null, note = why ?? digit
            return (
              <tr key={i}>{COLS.map(({ k, label }) => {
                const miss = !locked && !b[k].trim() && k !== 'gross' && k !== 'pkgs'
                const wrong = (k === 'gross' || k === 'pkgs') && b[k].trim() !== '' && numOf(b[k]) === null
                return (
                  <td key={k} data-l={label}>
                    <input id={`${uid}${i}${k}`} className={`blm-in ${miss || wrong || (k === 'no' && why?.includes('twice')) ? 'is-open' : ''}`} value={b[k]} readOnly={locked} autoComplete="off" inputMode={k === 'gross' ? 'decimal' : k === 'pkgs' ? 'numeric' : undefined}
                      aria-label={`${label}, container ${i + 1}${b.no && k !== 'no' ? ` (${b.no})` : ''}`} aria-describedby={k === 'no' && note ? `${uid}${i}n` : undefined} aria-invalid={wrong || undefined}
                      onChange={(e) => edit(i, k, e.target.value)} onBlur={() => { const t = TIDY[k](b[k]); if (!locked && t !== b[k]) edit(i, k, t) }} onKeyDown={(e) => key(e, i, k)} />
                    {k === 'no' && note && <p id={`${uid}${i}n`} className="blm-warn px-2 pt-0.5 text-[12.5px]">{note}</p>}
                    {wrong && <p className="blm-warn px-2 pt-0.5 text-[12.5px]">Not a number</p>}
                  </td>
                )
              })}{!locked && <td><button type="button" className="blm-x" aria-label={`Take container ${b.no || i + 1} off this BL`} onClick={() => remove(i)}><Trash2 size={15} aria-hidden="true" /></button></td>}</tr>
            )
          })}</tbody>
          <tfoot><tr><td>{total.count} container{total.count === 1 ? '' : 's'}</td><td /><td /><td>{total.gross !== null && weightText(total.gross)}</td><td>{total.pkgs !== null && countText(total.pkgs)}</td>{!locked && <td />}</tr></tfoot>
        </table>
      ) : <p className="text-[13.5px] text-text-muted">{locked ? 'No containers on this BL.' : 'No containers yet. Type them here or paste them from Excel; the booking does not need them first.'}</p>}

      <div className="mt-3 flex flex-wrap items-center gap-3">
        {!locked && <button type="button" id={`${uid}add`} className="blm-btn" onClick={add}>+ Add container</button>}
        {!locked && <button type="button" className="blm-btn" onClick={() => { setText(''); setPasting(true) }}>Paste from Excel</button>}
        <span className="text-[12.5px] text-text-muted">{typed ? <span className="blm-typed">Typed on this BL</span> : rows.length ? 'From the booking' : ''}</span>
        {typed && !locked && from.length > 0 && <button type="button" className="blm-link text-[12.5px]" aria-label="Use booking for the containers" onClick={() => { d.set('boxes', undefined); setSay('The containers of the booking are back.'); setTimeout(() => document.getElementById(`${uid}add`)?.focus(), 0) }}>Use booking</button>}
      </div>
      <p className="sr-only" role="status">{say}</p>
      <ConflictNote d={d} k="boxes" shown={Array.isArray(d.conflicts.boxes?.value) ? (d.conflicts.boxes!.value as BlBox[]).map((b) => [b.no, b.sizeType, b.seal, b.gross, b.pkgs].filter(Boolean).join(' · ')).join('\n') : 'The booking\'s containers'} />

      <BlPop open={pasting} onClose={() => setPasting(false)} wide title="Paste from Excel" subtitle="Copy the rows in Excel, with or without the heading, and paste them here." footer={<>
        <button type="button" className="blm-btn" onClick={() => setPasting(false)}>Cancel</button>
        <button type="button" className="blm-btn is-main" disabled={!found.length} onClick={() => { take(found); setPasting(false) }}>{found.length ? `Put ${found.length} on this BL` : 'Put on this BL'}</button></>}>
        <label className="block"><span className="blm-lab">Containers, one per line</span><textarea data-first rows={6} className="blm-in" value={text} onChange={(e) => setText(e.target.value)} placeholder={'KLNU4100017   40HC   KL204511   25120   420'} /></label>
        {text.trim() !== '' && !found.length && <p role="alert" className="blm-warn mt-2 text-[13.5px]">No container number was found in this text.</p>}
        {found.length > 0 && <div className="mt-4 max-h-72 overflow-auto" tabIndex={0} role="region" aria-label="What was read"><table className="w-full text-[13px]"><caption className="mb-1 text-left text-[12.5px] text-text-muted">Check that every column landed in its place</caption>
          <thead><tr>{COLS.map((c) => <th key={c.k} scope="col" className="px-2 py-1 text-left font-medium text-text-muted">{c.label}</th>)}<th scope="col" className="px-2 py-1 text-left font-medium text-text-muted">Note</th></tr></thead>
          <tbody>{found.map((b, i) => <tr key={i} className="border-t border-border font-mono">{COLS.map((c) => <td key={c.k} className="px-2 py-1">{b[c.k]}</td>)}<td className="px-2 py-1 font-sans text-[12.5px]">{boxNoWarning(b.no) ? <span className="blm-warn">{boxNoWarning(b.no)}</span> : known.has(b.no) ? 'Already here, filled in' : 'New'}</td></tr>)}</tbody></table></div>}
      </BlPop>
    </div>
  )
}
