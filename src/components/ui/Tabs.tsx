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

export function Tabs({ tabs, active, onChange }: Props) {
  return (
    <div className="flex flex-wrap gap-1 border-b border-line max-md:flex-nowrap max-md:overflow-x-auto">
      {tabs.map((t) => (
        <button
          key={t.key}
          onClick={() => onChange(t.key)}
          className={`relative -mb-px flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-[13px] font-medium transition-colors max-md:shrink-0 max-md:whitespace-nowrap ${
            active === t.key ? 'border-acc text-ink' : 'border-transparent text-mut hover:text-ink'
          }`}
        >
          {t.label}
          {t.badge !== undefined && t.badge > 0 && (
            <span
              className={`rounded-badge px-1.5 py-0.5 text-[10px] font-bold ${
                active === t.key ? 'bg-accs text-accink' : 'bg-hov text-ink'
              }`}
            >
              {t.badge}
            </span>
          )}
        </button>
      ))}
    </div>
  )
}
