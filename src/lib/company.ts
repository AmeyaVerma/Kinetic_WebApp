import { useAuthStore } from '../store/useAuthStore'
import { companyKindOf, type CompanyKind } from './companyKind'

/** The two companies the ERP runs. Everything company-specific (menu, brand, wording) keys off this one value (see companyKind.ts). */
export { companyKindOf, type CompanyKind }

export const BRAND: Record<CompanyKind, { name: string; tagline: string; short: string }> = {
  kinetic: { name: 'KINETIC LINE', tagline: 'LOGISTICS ERP', short: 'Kinetic Line' },
  rks: { name: 'RKS GLOBAL LOGISTICS', tagline: 'LOGISTICS ERP', short: 'RKS Global Logistics' },
  fedrex: { name: 'FEDREX TERMINALS', tagline: 'CFS OPERATIONS', short: 'Fedrex Terminals' },
}


/** Which company a row of the company list is: the mark on its row in the database (SQL 3620); by its name only where that mark is not there. */
export const companyKindFrom = (c: { name?: string | null; kind?: CompanyKind } | null | undefined): CompanyKind => c?.kind ?? companyKindOf(c?.name)

/** The active company's kind. Before a company is chosen this reads as Kinetic (the chooser and login are shown then). */
export function useCompanyKind(): CompanyKind {
  return useAuthStore((s) => companyKindFrom(s.companies.find((c) => c.id === s.activeCompanyId)))
}

/**
 * K5b: the kind that Freight FWD screens use. A company that has the Freight FWD switch on (tenants.ff_rks_rules) gets the RKS screens and rules;
 * RKS always does. The switch is OFF for Kinetic until K5c, so until then this equals useCompanyKind() for both companies. Brand, menu and
 * NVOCC-only places keep using useCompanyKind().
 */
export function useFfKind(): CompanyKind {
  return useAuthStore((s) => {
    const c = s.companies.find((x) => x.id === s.activeCompanyId)
    return companyKindFrom(c) === 'rks' || c?.ffRules ? 'rks' : 'kinetic'
  })
}

/** The open company is RKS, for code outside a component. */
export function isRksCompany(): boolean {
  const s = useAuthStore.getState()
  return companyKindFrom(s.companies.find((c) => c.id === s.activeCompanyId)) === 'rks'
}

/** The open company is Kinetic, for code outside a component. */
export function isKineticCompany(): boolean {
  const s = useAuthStore.getState()
  return companyKindFrom(s.companies.find((c) => c.id === s.activeCompanyId)) === 'kinetic'
}

/** Non-hook form of useFfKind(): does this company (default: the open one) run the RKS booking rules? Used by master pickers and other plain functions. */
export function ffRulesOn(companyId?: string | null): boolean {
  const s = useAuthStore.getState()
  const c = s.companies.find((x) => x.id === (companyId ?? s.activeCompanyId))
  return companyKindFrom(c) === 'rks' || !!c?.ffRules
}

/**
 * KP1: whether this company's access checks are answered by ticks (can(key)) instead of roles. RKS always; Kinetic once tenants.ticks_on is set.
 * The server uses the same switch (ticks_tenant). Use this for access gates; use useCompanyKind() only for brand, menu and Kinetic-only modules.
 */
export function useTicksOn(): boolean {
  return useAuthStore((s) => {
    const c = s.companies.find((x) => x.id === s.activeCompanyId)
    return companyKindFrom(c) !== 'kinetic' || !!c?.ffRules || !!c?.ticksOn
  })
}

/**
 * Kinetic parity (P0, 12 Dec): Kinetic Line = RKS + the NVOCC module. Every RKS screen, field, rule and access check is shared with Kinetic;
 * only the brand name, logo, company code (KL), colours and RKS business data (letterhead, RKS-only masters) stay per company.
 * Use this for every "RKS screen or rule" gate. Keep useCompanyKind() === 'rks' only for what is truly RKS's own (see docs/kinetic/KINETIC_NOTES.md, P0 list).
 */
export const rksLook = (k: CompanyKind): boolean => k === 'rks' || k === 'kinetic'
export function useRksLook(): boolean {
  return useAuthStore((s) => rksLook(companyKindFrom(s.companies.find((c) => c.id === s.activeCompanyId))))
}
/** Non-hook form of useRksLook() for plain functions. */
export function rksLookOn(companyId?: string | null): boolean {
  const s = useAuthStore.getState()
  return rksLook(companyKindFrom(s.companies.find((c) => c.id === (companyId ?? s.activeCompanyId))))
}

/** Modules that exist only for Kinetic (NVOCC carrier work, containers, HR, agents). RKS never shows or opens them. */
export const KINETIC_ONLY_PATHS = ['/free-days', '/documents', '/nvocc', '/mnr', '/portal/agent', '/requests', '/master/containers', '/fleet', '/dnd', '/bl', '/do', '/agreements', '/port-invoices']
/** Pages RKS no longer has (K8: Quotations is gone from the sidebar and its route). Kinetic keeps them. */
export const KINETIC_ONLY_EXACT = ['/freight/quotations', '/bookings']

/** The short code printed wherever a company's initials show (chooser, collapsed sidebar, switcher, intro). Set per company, never derived from the name. */
export const COMPANY_CODE: Record<CompanyKind, string> = { kinetic: 'KL', rks: 'RKS', fedrex: 'FT' }
export const companyCode = (name: string | null | undefined): string => COMPANY_CODE[companyKindOf(name)]
/** Full check #5: the company's name as it reads in a sentence ("Kinetic's agents"), so a page shared by both companies never names the other one. */
export const COMPANY_SHORT: Record<CompanyKind, string> = { kinetic: 'Kinetic', rks: 'RKS', fedrex: 'Fedrex' }
export function useCompanyShortName(): string {
  return COMPANY_SHORT[useCompanyKind()]
}
