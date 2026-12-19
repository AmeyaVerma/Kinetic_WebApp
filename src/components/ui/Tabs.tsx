interface Tab {
  key: string
  label: string
  badge?: number
}

interface Props {
  tabs: Tab[]
  active: string
  onChange: (key: string) => void
}

/** Underlined tabs: accent line under the active tab, a count chip that stays readable (light text on dark, dark on light). */
export function Tabs({ tabs, active, onChange }: Props) {
  return (
    <div role="tablist" className="flex flex-wrap gap-1 border-b border-border max-md:flex-nowrap max-md:overflow-x-auto max-md:[mask-image:linear-gradient(to_right,black_90%,transparent)]">
      {tabs.map((t) => (
        <button
          key={t.key}
          type="button"
          role="tab"
          aria-selected={active === t.key}
          onClick={() => onChange(t.key)}
          className={`relative -mb-px flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-fs-body font-medium transition-colors max-md:shrink-0 max-md:whitespace-nowrap ${
            active === t.key ? 'border-accent text-text' : 'border-transparent text-text-muted hover:text-text'
          }`}
        >
          {t.label}
          {t.badge !== undefined && t.badge > 0 && (
            <span className={`rounded-chip px-1.5 py-px text-fs-caption font-semibold ${active === t.key ? 'bg-accent-tint text-accent' : 'bg-surface-head text-text-2'}`}>
              {t.badge}
            </span>
          )}
        </button>
      ))}
    </div>
  )
}
