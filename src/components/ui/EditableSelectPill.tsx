import { useEffect } from 'react'
import { useStaged } from './SaveScope'
import { Hint } from './Hint'

/** Same pill styling as EditableTextPill, but a constrained <select> instead of free text.
    Inside a SaveScope (master screens) the pick waits for the Save button; elsewhere it saves on change, as before. */
export function EditableSelectPill({
  label,
  value,
  options,
  onChange,
  disabled,
  hint,
  check,
  onDraft,
}: {
  label: string
  value: string
  options: readonly string[]
  onChange: (v: string) => unknown
  disabled?: boolean
  /** Small note shown under the field, e.g. a pending-approval notice. */
  hint?: string
  /** Looks at the value while it is typed or picked and says in one line what seems wrong. Nothing is stopped. */
  check?: (v: string) => string | null
  /** Told what stands in the box, saved or not, for a check that needs two boxes. */
  onDraft?: (v: string) => void
}) {
  const { draft, setDraft, dirty, scoped } = useStaged({ value, label, onSave: onChange, disabled })
  useEffect(() => { onDraft?.(draft) }, [draft]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <label className={`block rounded-btn border bg-surface-2/60 px-3 py-2 focus-within:border-primary ${scoped && dirty ? 'border-accent-orange' : 'border-line'}`}>
      <p className="font-mono text-[10px] uppercase tracking-wide text-muted">{label}{scoped && dirty && <span className="ml-1 normal-case text-warning">· not saved</span>}</p>
      <select
        value={draft}
        disabled={disabled}
        onChange={(e) => {
          setDraft(e.target.value)
          if (!scoped) void onChange(e.target.value)
        }}
        className="mt-0.5 w-full bg-transparent text-[13px] text-heading focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
      >
        {/* The dropdown popup is browser-rendered with its own white
            background regardless of page theme — options need an explicit
            dark text color or they inherit the page's (possibly light)
            text color and become unreadable until hovered. */}
        {!options.includes(draft) && draft && (
          <option value={draft} className="bg-white text-[#0F172A]">{draft}</option>
        )}
        {options.map((o) => (
          <option key={o} value={o} className="bg-white text-[#0F172A]">{o}</option>
        ))}
      </select>
      {hint && <p className="mt-1 text-[11px] text-accent-orange">{hint}</p>}
      {check && <Hint text={check(draft)} />}
    </label>
  )
}
