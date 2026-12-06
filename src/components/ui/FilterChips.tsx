/** A row of filter chips; one is on. `counts` is optional and shown after the label. */
export function FilterChips<T extends string>({ options, value, onChange, counts, className = '' }: {
  options: readonly T[]
  value: T
  onChange: (v: T) => void
  counts?: Partial<Record<T, number>>
  className?: string
}) {
  return (
    <div role="group" className={`flex flex-wrap gap-2 ${className}`}>
      {options.map((o) => (
        <button
          key={o}
          type="button"
          aria-pressed={value === o}
          onClick={() => onChange(o)}
          className={`rounded-full border px-[13px] py-1.5 text-[12.5px] font-medium transition-colors ${value === o ? 'border-acc bg-acc text-accink' : 'border-line bg-card text-mut hover:border-acc'}`}
        >
          {o}{counts?.[o] != null && <span className="ml-1.5 opacity-70">{counts[o]}</span>}
        </button>
      ))}
    </div>
  )
}
