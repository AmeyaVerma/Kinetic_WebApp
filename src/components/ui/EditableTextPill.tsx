import { useStaged } from './SaveScope'

/** Free-text (alphanumeric) field. Inside a SaveScope (master screens) the change waits for the Save button;
    elsewhere it saves on blur, as before. */
export function EditableTextPill({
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
  /** Small note shown under the field, e.g. a pending-approval notice. */
  hint?: string
}) {
  const { draft, setDraft, dirty, scoped } = useStaged({ value, label, onSave: onChange, disabled })

  return (
    <label className={`block rounded-btn border bg-surface-2/60 px-3 py-2 focus-within:border-primary ${scoped && dirty ? 'border-accent-orange' : 'border-line'}`}>
      <p className="font-mono text-[10px] uppercase tracking-wide text-muted">{label}{scoped && dirty && <span className="ml-1 normal-case text-warning">· not saved</span>}</p>
      <input
        type="text"
        value={draft}
        disabled={disabled}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (!scoped && draft !== value) void onChange(draft)
        }}
        placeholder="—"
        className="mt-0.5 w-full bg-transparent text-[13px] text-heading placeholder:text-muted focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
      />
      {hint && <p className="mt-1 text-[11px] text-accent-orange">{hint}</p>}
    </label>
  )
}
