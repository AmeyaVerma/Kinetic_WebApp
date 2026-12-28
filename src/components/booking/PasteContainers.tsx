import { useState } from 'react'
import { containerNoProblem } from '../../lib/containerNo'
import { Button } from '../ui/Button'

/**
 * Paste a list of container numbers from Excel or an email (REQ-048): one per
 * line, or separated by tabs, commas or spaces. Each is checked (format and ISO
 * check digit), repeats and numbers already on the booking are flagged, and only
 * the good ones are added. The database checks them again when the booking is
 * saved (fleet, availability, not on another booking).
 */
export function PasteContainers({ existing, disabled, onAdd, startOpen, fleet }: { existing: string[]; disabled?: boolean; onAdd: (numbers: string[]) => void
  /** opened by a button elsewhere */ startOpen?: boolean
  /** the company's own fleet, when only a box of it can be saved: a number that is not in it is said at once */ fleet?: ReadonlySet<string> }) {
  const [text, setText] = useState('')
  const [open, setOpen] = useState(!!startOpen)

  const have = new Set(existing.map((x) => x.toUpperCase()))
  const seen = new Set<string>()
  const checked = text
    .split(/[\s,;]+/)
    .map((t) => t.trim().toUpperCase())
    .filter(Boolean)
    .map((no) => {
      let problem = containerNoProblem(no)
      if (!problem && have.has(no)) problem = 'Already on this booking.'
      if (!problem && seen.has(no)) problem = 'Listed twice.'
      if (!problem && fleet && !fleet.has(no)) problem = 'Not in the fleet. Ask an Admin to add it to the fleet.'
      seen.add(no)
      return { no, problem }
    })
  const good = checked.filter((c) => !c.problem)

  if (!open) {
    return (
      <button type="button" disabled={disabled} onClick={() => setOpen(true)} className="text-xs font-medium text-link hover:underline disabled:opacity-50">
        Paste a container list
      </button>
    )
  }
  return (
    <div className="space-y-2 rounded-btn border border-line bg-surface-2/40 p-3">
      <textarea
        autoFocus={startOpen}
        aria-label="Container numbers"
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={4}
        placeholder="Paste container numbers, one per line or separated by tabs or commas"
        className="w-full rounded-input border border-line bg-surface p-2 font-mono text-xs text-heading focus:border-primary focus:outline-none"
      />
      {checked.length > 0 && (
        <div className="max-h-40 overflow-y-auto text-xs">
          {checked.map((c, i) => (
            <p key={c.no + i} className={c.problem ? 'text-accent-coral' : 'text-body'}>
              <span className="font-mono">{c.no}</span> {c.problem ? `: ${c.problem}` : ': ok'}
            </p>
          ))}
        </div>
      )}
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          disabled={good.length === 0 || disabled}
          className="disabled:opacity-50"
          onClick={() => {
            onAdd(good.map((g) => g.no))
            setText('')
            setOpen(false)
          }}
        >
          Add {good.length} container{good.length === 1 ? '' : 's'}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => { setText(''); setOpen(false) }}>Cancel</Button>
        {checked.length > good.length && <span className="text-xs text-muted">{checked.length - good.length} will be left out.</span>}
      </div>
    </div>
  )
}
