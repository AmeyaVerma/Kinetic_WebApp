import { useState } from 'react'
import { Columns3 } from 'lucide-react'
import { Button } from '../ui/Button'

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
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-20 mt-2 max-h-80 w-56 overflow-y-auto rounded-btn border border-line bg-surface p-2 shadow-card">
            {columns.map((c) => (
              <label key={c.key} className="flex items-center gap-2 px-1.5 py-1 text-xs text-body">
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
        </>
      )}
    </div>
  )
}
