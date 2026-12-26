import type { KeyboardEvent } from 'react'
import { useAnyUnsaved } from './SaveScope'

interface Tab {
  key: string
  label: string
  badge?: number
  /** a word beside the label that says what is waiting inside, before it is opened ("1 missing", "Paid") */
  chip?: { text: string; tone: 'amber' | 'green' | 'red' }
}
const CHIP = { amber: 'bg-chip-customs-bg text-chip-customs-fg', green: 'bg-chip-delivered-bg text-chip-delivered-fg', red: 'bg-chip-hold-bg text-chip-hold-fg' }

/** Motion 63 (RKS): a 7 px amber dot on the active tab while the screen has unsaved changes (any SaveScope on the page). */
function UnsavedDot() {
  return <span className="m-popin inline-block h-[7px] w-[7px] shrink-0 rounded-full bg-[#F59E0B]" title="Unsaved changes" role="img" aria-label="Unsaved changes" data-testid="tab-unsaved-dot" />
}
const isRks = () => typeof document !== 'undefined' && ['rks', 'fedrex', 'kinetic'].includes(document.documentElement.getAttribute('data-tenant') ?? '')

interface Props {
  tabs: Tab[]
  active: string
  onChange: (key: string) => void
}

/** Underlined tabs: accent line under the active tab, a count chip that stays readable (light text on dark, dark on light). */
export function Tabs({ tabs, active, onChange }: Props) {
  const unsaved = useAnyUnsaved() && isRks()
  // the arrows, Home and End move along the tabs; Enter or Space opens the one with the focus (Tab still goes through them as before)
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]')], at = all.indexOf(document.activeElement as HTMLButtonElement)
    if (at < 0) return
    const to = e.key === 'ArrowRight' ? (at + 1) % all.length : e.key === 'ArrowLeft' ? (at || all.length) - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : -1
    if (to < 0) return
    e.preventDefault()
    all[to].focus()
  }
  return (
    <div role="tablist" onKeyDown={move} className="flex flex-wrap gap-1 border-b border-border max-md:flex-nowrap max-md:overflow-x-auto max-md:[mask-image:linear-gradient(to_right,black_90%,transparent)]">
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
          {unsaved && active === t.key && <UnsavedDot />}
          {t.chip && <span className={`rounded-chip px-1.5 py-px text-fs-caption font-semibold ${CHIP[t.chip.tone]}`}>{t.chip.text}</span>}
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

/** Ameya's UI fixes (glass design, 20 Dec): a long row of tabs in named sections. From a tablet up, each section is a captioned group
 *  of the usual underlined tabs; on a phone it is one picker with the sections as headings, so nothing scrolls sideways.
 *  A section with no tab the person may open is left out. */
export function GroupedTabs({ groups, active, onChange, label = 'Section' }: { groups: { title: string; tabs: Tab[] }[]; active: string; onChange: (key: string) => void; label?: string }) {
  const shown = groups.filter((g) => g.tabs.length > 0)
  const unsaved = useAnyUnsaved() && isRks()
  return (
    <>
      <label className="flex items-center gap-2 text-fs-body font-medium text-text-2 md:hidden">
        {label}
        <select value={active} onChange={(e) => onChange(e.target.value)} className="min-w-0 flex-1 rounded-input border border-border bg-surface px-3 py-2 text-fs-body text-text" data-testid="grouped-tabs-pick">
          {shown.map((g) => <optgroup key={g.title} label={g.title}>{g.tabs.map((t) => <option key={t.key} value={t.key}>{t.label}{t.badge ? ` (${t.badge})` : ''}</option>)}</optgroup>)}
        </select>
      </label>
      {/* A14: each section is a row of tabs of its own; one row with captions between is read wrongly by a screen reader */}
      <div className="hidden flex-wrap items-end gap-x-7 gap-y-3 border-b border-border md:flex">
        {shown.map((g) => (
          <div key={g.title} className="min-w-0">
            <p className="px-3.5 pb-0.5 text-fs-caption font-semibold uppercase tracking-[0.08em] text-text-muted">{g.title}</p>
            <div className="flex flex-wrap gap-1" role="tablist" aria-label={g.title}>
              {g.tabs.map((t) => (
                <button key={t.key} type="button" role="tab" aria-selected={active === t.key} onClick={() => onChange(t.key)}
                  className={`relative -mb-px flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-fs-body font-medium transition-colors ${active === t.key ? 'border-accent text-text' : 'border-transparent text-text-muted hover:text-text'}`}>
                  {t.label}
                  {unsaved && active === t.key && <UnsavedDot />}
                  {t.badge !== undefined && t.badge > 0 && <span className={`rounded-chip px-1.5 py-px text-fs-caption font-semibold ${active === t.key ? 'bg-accent-tint text-accent' : 'bg-surface-head text-text-2'}`}>{t.badge}</span>}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </>
  )
}
