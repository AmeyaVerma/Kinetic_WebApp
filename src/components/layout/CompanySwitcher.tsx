import { useEffect, useState } from 'react'
import { Building2, Check, ChevronDown } from 'lucide-react'
import { companyCode } from '../../lib/company'
import { staffLabel } from '../../lib/rbac'
import { useAuthStore } from '../../store/useAuthStore'
import { useUiStore } from '../../store/useUiStore'

/** Top-bar company switcher. Same behaviour as before (including the unsaved-changes guard); only the look changed. */
export function CompanySwitcher() {
  const companies = useAuthStore((s) => s.companies)
  const activeCompanyId = useAuthStore((s) => s.activeCompanyId)
  const setActiveCompany = useAuthStore((s) => s.setActiveCompany)
  const unsavedChanges = useUiStore((s) => s.unsavedChanges)
  const [open, setOpen] = useState(false)
  useEffect(() => { if (!open) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k) }, [open])
  const active = companies.find((c) => c.id === activeCompanyId)
  const canSwitch = companies.length > 1
  if (!active) return null

  const pick = async (id: string) => {
    setOpen(false)
    if (id === activeCompanyId) return
    if (unsavedChanges > 0 && !window.confirm(`You have ${unsavedChanges} unsaved change${unsavedChanges === 1 ? '' : 's'}. Switch company and discard them?`)) return
    await setActiveCompany(id)
  }

  return (
    <div className="relative shrink-0">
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
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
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
