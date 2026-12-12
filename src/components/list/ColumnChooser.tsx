import { useState } from 'react'
import { Columns3 } from 'lucide-react'
import { Button } from '../ui/Button'
import { PopoverPanel } from '../ui/PopoverPanel'

/**
 * Tick which columns a list shows (REQ-047). The choice is saved by useSavedColumns.
 * Siddharth 50: the menu says how many columns show, lists the columns that always show (ticked, greyed), and has Show all and
 * Reset (back to the list's own starting set). It closes on Esc and on a click outside (PopoverPanel).
 */
export function ColumnChooser({
  columns,
  visible,
  onChange,
  fixed = [],
  defaults,
}: {
  columns: { key: string; label: string }[]
  visible: string[]
  onChange: (next: string[]) => void
  /** Columns that always show and cannot be hidden (shown ticked and greyed, for the full picture). */
  fixed?: string[]
  /** The starting set; Reset goes back to it. Without it Reset shows every column. */
  defaults?: string[]
}) {
  const [open, setOpen] = useState(false)
  const shown = columns.filter((c) => visible.includes(c.key)).length
  const all = columns.map((c) => c.key)
  const start = defaults ?? all
  const atStart = start.length === visible.filter((k) => all.includes(k)).length && start.every((k) => visible.includes(k))
  return (
    <div className="relative">
      <Button size="sm" variant="secondary" onClick={() => setOpen((o) => !o)} aria-expanded={open} title={`${shown + fixed.length} of ${columns.length + fixed.length} columns shown`}>
        <Columns3 size={13} /> Columns{shown < columns.length ? ` (${shown + fixed.length} of ${columns.length + fixed.length})` : ''}
      </Button>
      {open && (
        <PopoverPanel onClose={() => setOpen(false)} title="Columns" className="md:w-60">
          <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2 text-[11px] text-muted">
            <span>{shown + fixed.length} of {columns.length + fixed.length} shown</span>
            <span className="flex gap-3">
              <button type="button" className="font-semibold text-link hover:underline disabled:opacity-40 disabled:no-underline" disabled={shown === columns.length} onClick={() => onChange(all)}>Show all</button>
              <button type="button" className="font-semibold text-link hover:underline disabled:opacity-40 disabled:no-underline" disabled={atStart} onClick={() => onChange(start)}>Reset</button>
            </span>
          </div>
          <div className="p-2 md:max-h-80 md:overflow-y-auto">
            {fixed.map((label) => (
              <label key={`fixed-${label}`} className="flex min-h-11 items-center gap-2 px-1.5 py-1 text-sm text-muted md:min-h-0 md:text-xs" title="Always shown">
                <input type="checkbox" checked disabled className="h-3.5 w-3.5 accent-acc" />
                {label} <span className="ml-auto text-[10px]">always</span>
              </label>
            ))}
            {columns.map((c) => (
              <label key={c.key} className="flex min-h-11 cursor-pointer items-center gap-2 px-1.5 py-1 text-sm text-body md:min-h-0 md:text-xs">
                <input
                  type="checkbox"
                  checked={visible.includes(c.key)}
                  onChange={(e) =>
                    onChange(
                      e.target.checked
                        ? columns.map((x) => x.key).filter((k) => k === c.key || visible.includes(k))
                        : visible.filter((k) => k !== c.key),
                    )
                  }
                  className="h-3.5 w-3.5 accent-acc"
                />
                {c.label}
              </label>
            ))}
          </div>
        </PopoverPanel>
      )}
    </div>
  )
}
