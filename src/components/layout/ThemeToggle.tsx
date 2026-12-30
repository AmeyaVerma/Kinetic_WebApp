import { Monitor, Moon, Sun } from 'lucide-react'
import { useUiStore, type ThemeMode } from '../../store/useUiStore'
import { withThemeFlow } from '../../lib/motionKit'

const OPTIONS: { mode: ThemeMode; label: string; Icon: typeof Sun }[] = [
  { mode: 'light', label: 'Light', Icon: Sun },
  { mode: 'dark', label: 'Dark', Icon: Moon },
  { mode: 'auto', label: 'Same as computer', Icon: Monitor },
]

/** Light / Dark / Auto. `compact` is the three-icon switch for the top bar; the full one carries words (profile menu). */
export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const mode = useUiStore((s) => s.themeMode)
  const setThemeMode = useUiStore((s) => s.setThemeMode)
  return (
    <div role="radiogroup" aria-label="Theme" className="inline-flex rounded-card border border-border bg-surface p-0.5">
      {OPTIONS.map(({ mode: m, label, Icon }) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={mode === m}
          aria-label={label}
          title={label}
          onClick={(e) => { if (m !== mode) withThemeFlow(() => setThemeMode(m), e.currentTarget); else setThemeMode(m) }}
          className={`press inline-flex items-center justify-center gap-1.5 rounded-chip text-fs-table font-semibold ${compact ? 'h-7 w-7' : 'px-2.5 py-1.5'} ${mode === m ? 'bg-accent text-accent-ink' : 'text-text-muted hover:bg-surface-head hover:text-text'}`}
        >
          <Icon size={15} />
          {!compact && <span>{label}</span>}
        </button>
      ))}
    </div>
  )
}

/** One round button for the top bar: a click flips between light and dark (a moon in light, a sun in dark). Auto is still on the chooser's switch. */
export function ThemeMoonButton() {
  const theme = useUiStore((s) => s.theme)
  const setThemeMode = useUiStore((s) => s.setThemeMode)
  const dark = theme === 'dark'
  const label = dark ? 'Switch to light mode' : 'Switch to dark mode'
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={(e) => withThemeFlow(() => setThemeMode(dark ? 'light' : 'dark'), e.currentTarget)}
      className="press flex h-9 w-9 items-center justify-center rounded-card text-text-muted hover:bg-surface-head hover:text-text"
    >
      {dark ? <Sun size={18} /> : <Moon size={18} />}
    </button>
  )
}
