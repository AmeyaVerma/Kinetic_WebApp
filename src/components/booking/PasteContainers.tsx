import { useMemo, useState } from 'react'
import { knownType, numbersOnly, readBoxList, type PastedBox } from '../../lib/containerPaste'
import { Button } from '../ui/Button'

/**
 * Paste a list of container numbers from Excel or an email (REQ-048): one per
 * line, or separated by tabs, commas or spaces. Each is checked (format and ISO
 * check digit), repeats and numbers already on the booking are flagged, and only
 * the good ones are added. The database checks them again when the booking is
 * saved (fleet, availability, not on another booking).
 * 28 Dec (package 069): a type, seal, packages and weights beside the number come
 * along; a number that is not in our fleet is marked here, not first at Save; and
 * it says so when the booked number of containers goes up.
 */
export function PasteContainers({ existing, disabled, onAdd, fleet, rows, types, startOpen }: { existing: string[]; disabled?: boolean; onAdd: (boxes: PastedBox[]) => void; /** our containers; none given or not loaded yet: not checked here */ fleet?: { containerNo: string }[]; /** how many containers the booking has now, with and without a number */ rows: number; types: string[]
  /** opened by a button elsewhere */ startOpen?: boolean }) {
  const [text, setText] = useState('')
  const [open, setOpen] = useState(!!startOpen)

  const have = new Set(existing.map((x) => x.toUpperCase()))
  const ours = useMemo(() => new Set((fleet ?? []).map((c) => c.containerNo.toUpperCase().replace(/[\s-]/g, ''))), [fleet])
  const checked = readBoxList(text).map((b) => {
    const type = knownType(b.type, types)
    return { ...b, type, problem: b.problem ?? (have.has(b.no) ? 'Already on this booking.' : ours.size && !ours.has(b.no) ? 'Not in the fleet. Ask an Admin to add it to the fleet.' : null) }
  })
  const good = checked.filter((c) => !c.problem), plain = numbersOnly(good)
  const total = Math.max(rows, existing.length + good.length)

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
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={4}
        aria-label="Container list"
        placeholder={'Paste container numbers, or rows from Excel: container no., type, seal, packages, net kg, gross kg'}
        className="w-full rounded-input border border-line bg-surface p-2 font-mono text-xs text-heading focus:border-primary focus:outline-none"
      />
      {checked.length > 0 && (
        <div className="max-h-40 overflow-y-auto text-xs">
          {checked.map((c, i) => (
            <p key={c.no + i} className={c.problem ? 'text-accent-coral' : 'text-body'}>
              <span className="font-mono">{c.no}</span> {c.problem ? `: ${c.problem}` : plain ? ': ok' : `: ${[c.type, c.seal && `seal ${c.seal}`, c.custom && `custom seal ${c.custom}`, c.packages && `${c.packages} packages`, c.net && `net ${c.net} kg`, c.gross && `gross ${c.gross} kg`].filter(Boolean).join(', ') || 'number only'}`}
            </p>
          ))}
        </div>
      )}
      {total > rows && rows > 0 && <p className="text-xs text-amber-700 dark:text-amber-300" role="note">The booking has {rows} container{rows === 1 ? '' : 's'}. With this list the number goes to {total}.</p>}
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          disabled={good.length === 0 || disabled}
          className="disabled:opacity-50"
          onClick={() => {
            onAdd(good)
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
