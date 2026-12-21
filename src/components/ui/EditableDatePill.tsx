import { DateInput } from './DateInput'
import { useStaged } from './SaveScope'

/** "YYYY-MM-DDTHH:mm" (datetime-local's format) from any date-ish string —
    a plain "2025-05-13" date, or a full timestamp. Reads/writes in UTC
    (not the viewer's local timezone) so the same value displays the same
    way for everyone, matching how these fields behaved before time was
    added — this only widens what was date-only into date+time, it
    doesn't introduce per-viewer timezone shifting. */
function toInputValue(v: string): string {
  if (!v) return ''
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
}

/** Date+time field editable by typing or via the native calendar/clock
    picker. Inside a SaveScope (master screens) the change waits for Save; elsewhere it saves on blur. */
export function EditableDatePill({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string
  value: string
  onChange: (v: string) => unknown
  disabled?: boolean
}) {
  const saved = toInputValue(value)
  const { draft, setDraft, dirty, scoped } = useStaged({ value: saved, label, onSave: onChange, disabled, equals: (a, b) => a === b || !a })
  const pending = scoped && dirty && !!draft

  return (
    <label className={`block rounded-btn border bg-surface-2/60 px-3 py-2 focus-within:border-primary ${pending ? 'border-accent-orange' : 'border-line'}`}>
      <p className="font-mono text-[10px] uppercase tracking-wide text-muted">{label}{pending && <span className="ml-1 normal-case text-warning">· not saved</span>}</p>
      <input
        type="datetime-local"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        disabled={disabled}
        onBlur={() => {
          if (!scoped && draft && draft !== saved) void onChange(draft)
        }}
        className="mt-0.5 w-full bg-transparent text-[13px] text-heading focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
      />
    </label>
  )
}

/** Plain calendar-date field (no time component) editable via typing or the
    native date picker. Inside a SaveScope the change waits for Save; elsewhere it saves when picked. */
export function EditableDateOnlyPill({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string
  value: string
  onChange: (v: string) => unknown
  disabled?: boolean
}) {
  const { draft, setDraft, dirty, scoped } = useStaged({ value, label, onSave: onChange, disabled })
  return (
    <label className={`block rounded-btn border bg-surface-2/60 px-3 py-2 focus-within:border-primary ${scoped && dirty ? 'border-accent-orange' : 'border-line'}`}>
      <p className="font-mono text-[10px] uppercase tracking-wide text-muted">{label}{scoped && dirty && <span className="ml-1 normal-case text-warning">· not saved</span>}</p>
      <DateInput
        value={draft}
        onChange={(v) => { setDraft(v); if (!scoped && v !== value) void onChange(v) }}
        disabled={disabled}
        aria-label={label}
        className="mt-0.5"
        inputClassName="bg-transparent text-[13px] text-heading focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
      />
    </label>
  )
}

/** Siddharth, 21 Dec 2026 (Kinetic voyage cut-offs): a date-and-time field that keeps the India wall-clock text as typed
    ("YYYY-MM-DDTHH:MM", or "YYYY-MM-DD" at midnight), with no time-zone shift. Used on a booking's vessel legs, which the
    database keeps in sync with the voyage master (SQL 2480). Inside a SaveScope the change waits for Save; elsewhere it saves on blur. */
export function EditableWallTimePill({
  label,
  value,
  onChange,
  disabled,
  hint,
}: {
  label: string
  value: string
  onChange: (v: string) => unknown
  disabled?: boolean
  hint?: string
}) {
  const wall = (v: string) => (!v ? '' : v.length === 10 ? `${v}T00:00` : v.slice(0, 16))
  const out = (v: string) => (!v ? '' : v.endsWith('T00:00') ? v.slice(0, 10) : v)
  const saved = wall(value)
  const { draft, setDraft, dirty, scoped } = useStaged({ value: saved, label, onSave: (v: string) => onChange(out(v)), disabled })
  const pending = scoped && dirty
  return (
    <label title={hint} className={`block rounded-btn border bg-surface-2/60 px-3 py-2 focus-within:border-primary ${pending ? 'border-accent-orange' : 'border-line'}`}>
      <p className="font-mono text-[10px] uppercase tracking-wide text-muted">{label}{pending && <span className="ml-1 normal-case text-warning">· not saved</span>}</p>
      <input
        type="datetime-local"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        disabled={disabled}
        onBlur={() => { if (!scoped && draft !== saved) void onChange(out(draft)) }}
        className="mt-0.5 w-full bg-transparent text-[13px] text-heading focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
      />
    </label>
  )
}
