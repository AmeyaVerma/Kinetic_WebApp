import { useAuthStore } from '../store/useAuthStore'

/** The two companies the ERP runs. Everything company-specific (menu, brand, wording) keys off this one value. */
export type CompanyKind = 'kinetic' | 'rks'

export const BRAND: Record<CompanyKind, { name: string; tagline: string; short: string }> = {
  kinetic: { name: 'KINETIC LINE', tagline: 'LOGISTICS ERP', short: 'Kinetic Line' },
  rks: { name: 'RKS GLOBAL LOGISTICS', tagline: 'LOGISTICS ERP', short: 'RKS Global Logistics' },
}

export const companyKindOf = (name: string | null | undefined): CompanyKind => (/^rks/i.test(name ?? '') ? 'rks' : 'kinetic')

/** The active company's kind. Before a company is chosen this reads as Kinetic (the chooser and login are shown then). */
export function useCompanyKind(): CompanyKind {
  return useAuthStore((s) => companyKindOf(s.companies.find((c) => c.id === s.activeCompanyId)?.name))
}

/** Modules that exist only for Kinetic (NVOCC carrier work, containers, HR, agents). RKS never shows or opens them. */
export const KINETIC_ONLY_PATHS = ['/nvocc', '/mnr', '/hr', '/portal/agent', '/requests', '/master/containers']
