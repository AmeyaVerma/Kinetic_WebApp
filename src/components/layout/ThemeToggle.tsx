import { Monitor, Moon, Sun } from 'lucide-react'
import { useUiStore, type ThemeMode } from '../../store/useUiStore'

const OPTIONS: { mode: ThemeMode; label: string; Icon: typeof Sun }[] = [
  { mode: 'light', label: 'Light', Icon: Sun },
  { mode: 'dark', label: 'Dark', Icon: Moon },
  { mode: 'auto', label: 'Auto (follows this device)', Icon: Monitor },
]

/** Light / Dark / Auto. `compact` is the three-icon switch for the top bar; the full one carries words (profile menu). */
export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const mode = useUiStore((s) => s.themeMode)
  const setThemeMode = useUiStore((s) => s.setThemeMode)
  return (
    <div role="radiogroup" aria-label="Theme" className="inline-flex rounded-[8px] border border-line bg-card p-0.5">
      {OPTIONS.map(({ mode: m, label, Icon }) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={mode === m}
          aria-label={label}
          title={label}
          onClick={() => setThemeMode(m)}
          className={`press inline-flex items-center justify-center gap-1.5 rounded-[6px] text-xs font-semibold ${compact ? 'h-7 w-7' : 'px-2.5 py-1.5'} ${mode === m ? 'bg-acc text-accink' : 'text-mut hover:bg-hov hover:text-ink'}`}
        >
          <Icon size={15} />
          {!compact && <span>{m === 'auto' ? 'Auto' : label}</span>}
        </button>
      ))}
    </div>
  )
}
