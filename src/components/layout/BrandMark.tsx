import { useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { useCompanyBrand } from '../../lib/useCompanyBrand'
import { companyCode } from '../../lib/company'
import { staffLabel } from '../../lib/rbac'
import { useAuthStore } from '../../store/useAuthStore'
import { useUiStore } from '../../store/useUiStore'

/**
 * Top-left of the sidebar: the ACTIVE company's brand, never a fixed one. The whole logo sits inside a fixed box with even padding
 * (object-contain, never cropped), expanded and collapsed. While the mark loads, or when a company has none, the company's short
 * code (KL, RKS) stands in. The company switch list opens right here, inside the sidebar, under the name. The marks have dark
 * letters, so in dark mode they sit on a white rounded box.
 */
export function BrandMark({ collapsed }: { collapsed: boolean }) {
  const brand = useCompanyBrand()
  const companies = useAuthStore((s) => s.companies)
  const activeCompanyId = useAuthStore((s) => s.activeCompanyId)
  const setActiveCompany = useAuthStore((s) => s.setActiveCompany)
  const unsavedChanges = useUiStore((s) => s.unsavedChanges)
  const [open, setOpen] = useState(false)
  const canSwitch = companies.length > 1

  const pick = async (id: string) => {
    setOpen(false)
    if (id === activeCompanyId) return
    if (unsavedChanges > 0 && !window.confirm(`You have ${unsavedChanges} unsaved change${unsavedChanges === 1 ? '' : 's'}. Switch company and discard them?`)) return
    await setActiveCompany(id)
  }

  const codeChip = (
    <div
      className="flex h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border border-primary/30 bg-[var(--rail-hover)] px-2 text-xs font-bold tracking-wide text-primary"
      title={brand.shortName}
      aria-label={brand.shortName}
    >
      {brand.initials}
    </div>
  )
  // the logo box: fixed size, even padding, the whole logo always visible
  const logoBox = (w: string) => (
    <div className={`flex h-[60px] ${w} shrink-0 items-center justify-center rounded-xl p-2 ${brand.dark ? '' : 'border border-[var(--rail-border)] bg-white'}`} title={brand.shortName}>
      <img src={brand.logoUrl ?? ''} alt={brand.shortName} className="h-full max-h-[44px] w-auto max-w-full object-contain" />
    </div>
  )

  const switcher = canSwitch && open && (
    <ul className="mt-2 space-y-1 rounded-xl border border-[var(--rail-border)] bg-[var(--rail-hover)] p-1.5" role="listbox" aria-label="Switch company">
      {companies.map((c) => (
        <li key={c.id}>
          <button
            type="button"
            role="option"
            aria-selected={c.id === activeCompanyId}
            onClick={() => void pick(c.id)}
            className={`flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-xs hover:bg-black/20 ${c.id === activeCompanyId ? 'font-semibold text-primary' : 'text-[var(--rail-ink)]'}`}
          >
            <span className="flex h-6 min-w-8 items-center justify-center rounded-md bg-primary/15 px-1 text-[10px] font-bold text-primary">{companyCode(c.name)}</span>
            <span className="min-w-0 flex-1"><span className="block truncate">{c.name}</span><span className="block text-[10px] text-[var(--rail-muted)]">{staffLabel(c.role, /^rks/i.test(c.name))}</span></span>
            {c.id === activeCompanyId && <Check size={13} />}
          </button>
        </li>
      ))}
    </ul>
  )

  if (collapsed) {
    return (
      <div className="flex flex-col items-center px-2 pb-6 pt-6">
        <button type="button" disabled={!canSwitch} onClick={() => setOpen((v) => !v)} aria-label={canSwitch ? 'Switch company' : brand.shortName} className={canSwitch ? 'cursor-pointer' : 'cursor-default'}>
          {codeChip}
        </button>
        {canSwitch && open && (
          <div className="mt-2 flex flex-col gap-1.5">
            {companies.map((c) => (
              <button key={c.id} type="button" title={c.name} onClick={() => void pick(c.id)} className={`flex h-8 min-w-11 items-center justify-center rounded-lg px-1 text-[10px] font-bold ${c.id === activeCompanyId ? 'bg-primary text-primary-ink' : 'bg-[var(--rail-hover)] text-[var(--rail-muted)] hover:text-[var(--rail-ink)]'}`}>
                {companyCode(c.name)}
              </button>
            ))}
          </div>
        )}
      </div>
    )
  }

  const text = (
    <div className="min-w-0 flex-1 leading-tight">
      {!brand.logoUrl && <p className="break-words font-display text-[15px] font-bold leading-snug tracking-wide text-[var(--rail-ink)]">{brand.name}</p>}
      <p className="text-[10px] font-medium tracking-[0.14em] text-[var(--rail-muted)]">{brand.logoUrl ? 'Logistics ERP' : 'LOGISTICS ERP'}</p>
    </div>
  )

  return (
    <div className="px-4 pb-5 pt-6">
      {brand.logoUrl ? logoBox('w-full') : null}
      <button
        type="button"
        disabled={!canSwitch}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={canSwitch ? open : undefined}
        title={canSwitch ? 'Switch company' : undefined}
        className={`mt-2.5 flex w-full items-center gap-2.5 text-left ${canSwitch ? 'cursor-pointer rounded-lg hover:bg-[var(--rail-hover)]' : 'cursor-default'}`}
      >
        {brand.logoUrl ? null : codeChip}
        {text}
        {canSwitch && <ChevronDown size={14} className={`shrink-0 text-[var(--rail-muted)] transition-transform ${open ? 'rotate-180' : ''}`} />}
      </button>
      {switcher}
    </div>
  )
}
