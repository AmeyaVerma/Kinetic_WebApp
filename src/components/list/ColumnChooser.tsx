import { useState } from 'react'
import { Columns3 } from 'lucide-react'
import { Button } from '../ui/Button'
import { PopoverPanel } from '../ui/PopoverPanel'

/** Tick which columns a list shows (REQ-047). The choice is saved by useSavedColumns. */
export function ColumnChooser({
  columns,
  visible,
  onChange,
}: {
  columns: { key: string; label: string }[]
  visible: string[]
  onChange: (next: string[]) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className="relative">
      <Button size="sm" variant="secondary" onClick={() => setOpen((o) => !o)}>
        <Columns3 size={13} /> Columns
      </Button>
      {open && (
        <PopoverPanel onClose={() => setOpen(false)} title="Columns" className="md:w-56">
          <div className="p-2 md:max-h-80 md:overflow-y-auto">
            {columns.map((c) => (
              <label key={c.key} className="flex min-h-11 items-center gap-2 px-1.5 py-1 text-sm text-body md:min-h-0 md:text-xs">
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
                  className="h-3.5 w-3.5 accent-[#10B981]"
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
