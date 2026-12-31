import { useRef, useState } from 'react'
import { useDismiss } from '../../lib/useDismiss'
import { Building2, Check, ChevronDown } from 'lucide-react'
import { flowDrain, flowFill, flowUp, heroPool } from '../../lib/flow'
import { companyCode, companyKindOf } from '../../lib/company'
import { staffLabel } from '../../lib/rbac'
import { useAuthStore } from '../../store/useAuthStore'
import { useUiStore } from '../../store/useUiStore'
import { letGo, typedAndUnsaved } from '../../lib/leaveGuard'

/** Top-bar company switcher. Same behaviour as before (including the unsaved-changes guard); only the look changed. */
export function CompanySwitcher() {
  const companies = useAuthStore((s) => s.companies)
  const activeCompanyId = useAuthStore((s) => s.activeCompanyId)
  const setActiveCompany = useAuthStore((s) => s.setActiveCompany)
  const unsavedChanges = useUiStore((s) => s.unsavedChanges)
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useDismiss(open, () => setOpen(false), box)
  const active = companies.find((c) => c.id === activeCompanyId)
  const canSwitch = companies.length > 1
  if (!active) return null

  const pick = async (id: string) => {
    setOpen(false)
    if (id === activeCompanyId) return
    const n = unsavedChanges
    if (n > 0 || typedAndUnsaved()) {
      if (!window.confirm(`You have ${n > 1 ? `${n} unsaved changes` : 'unsaved changes'}. Switch company and discard them?`)) return
      letGo()
    }
    // 30 Dec (kr/132): the company picked pours over the page from here, the colours of the one being left running ahead of it
    const kind = (cid: string | null) => companyKindOf(companies.find((c) => c.id === cid)?.name), before = useAuthStore.getState().authError
    const covered = flowFill(kind(id), box.current?.getBoundingClientRect() ?? null, { ms: 1000, from: kind(activeCompanyId), rest: true, r: 12 })
    await setActiveCompany(id, covered)
    const after = useAuthStore.getState().authError
    if (after && after !== before && flowUp()) { await covered; void flowDrain(heroPool(), 700) } // it could not be opened: give the page back
  }

  return (
    <div ref={box} className="relative shrink-0">
      <button
        type="button"
        disabled={!canSwitch}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={canSwitch ? open : undefined}
        title={canSwitch ? 'Switch company' : 'The company everything you do belongs to'}
        className={`inline-flex items-center gap-2 rounded-card border border-border px-3 py-[7px] text-fs-body font-semibold text-text ${canSwitch ? 'cursor-pointer hover:border-accent' : 'cursor-default'}`}
      >
        <Building2 size={15} className="text-accent" />
        <span className="hidden max-w-[9rem] truncate sm:inline">{active.name}</span>
        <span className="sm:hidden">{companyCode(active.name)}</span>
        {canSwitch && <ChevronDown size={14} className={`text-text-muted transition-transform ${open ? 'rotate-180' : ''}`} />}
      </button>
      {canSwitch && open && (
        <>
          <ul role="listbox" aria-label="Switch company" className="absolute right-0 z-20 mt-2 w-64 rounded-card border border-border bg-surface p-1.5 shadow-card">
            {companies.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={c.id === activeCompanyId}
                  onClick={() => void pick(c.id)}
                  className={`flex w-full items-center gap-2 rounded-card px-2 py-2 text-left text-fs-table hover:bg-surface-head ${c.id === activeCompanyId ? 'font-semibold text-accent' : 'text-text'}`}
                >
                  <span className="flex h-6 min-w-8 items-center justify-center rounded-chip bg-accent-tint px-1 text-[10px] font-bold text-accent">{companyCode(c.name)}</span>
                  <span className="min-w-0 flex-1"><span className="block truncate">{c.name}</span><span className="block text-[10px] text-text-muted">{staffLabel(c.role, /^rks/i.test(c.name))}</span></span>
                  {c.id === activeCompanyId && <Check size={13} />}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
