import { useAuthStore } from '../store/useAuthStore'

/** The two companies the ERP runs. Everything company-specific (menu, brand, wording) keys off this one value. */
export type CompanyKind = 'kinetic' | 'rks' | 'fedrex'

export const BRAND: Record<CompanyKind, { name: string; tagline: string; short: string }> = {
  kinetic: { name: 'KINETIC LINE', tagline: 'LOGISTICS ERP', short: 'Kinetic Line' },
  rks: { name: 'RKS GLOBAL LOGISTICS', tagline: 'LOGISTICS ERP', short: 'RKS Global Logistics' },
  fedrex: { name: 'FEDREX TERMINALS', tagline: 'CFS OPERATIONS', short: 'Fedrex Terminals' },
}

export const companyKindOf = (name: string | null | undefined): CompanyKind => (/^rks/i.test(name ?? '') ? 'rks' : /^fedrex/i.test(name ?? '') ? 'fedrex' : 'kinetic')

/** The active company's kind. Before a company is chosen this reads as Kinetic (the chooser and login are shown then). */
export function useCompanyKind(): CompanyKind {
  return useAuthStore((s) => companyKindOf(s.companies.find((c) => c.id === s.activeCompanyId)?.name))
}

/**
 * K5b: the kind that Freight FWD screens use. A company that has the Freight FWD switch on (tenants.ff_rks_rules) gets the RKS screens and rules;
 * RKS always does. The switch is OFF for Kinetic until K5c, so until then this equals useCompanyKind() for both companies. Brand, menu and
 * NVOCC-only places keep using useCompanyKind().
 */
export function useFfKind(): CompanyKind {
  return useAuthStore((s) => {
    const c = s.companies.find((x) => x.id === s.activeCompanyId)
    return companyKindOf(c?.name) === 'rks' || c?.ffRules ? 'rks' : 'kinetic'
  })
}

/** Non-hook form of useFfKind(): does this company (default: the open one) run the RKS booking rules? Used by master pickers and other plain functions. */
export function ffRulesOn(companyId?: string | null): boolean {
  const s = useAuthStore.getState()
  const c = s.companies.find((x) => x.id === (companyId ?? s.activeCompanyId))
  return companyKindOf(c?.name) === 'rks' || !!c?.ffRules
}

/**
 * KP1: whether this company's access checks are answered by ticks (can(key)) instead of roles. RKS always; Kinetic once tenants.ticks_on is set.
 * The server uses the same switch (ticks_tenant). Use this for access gates; use useCompanyKind() only for brand, menu and Kinetic-only modules.
 */
export function useTicksOn(): boolean {
  return useAuthStore((s) => {
    const c = s.companies.find((x) => x.id === s.activeCompanyId)
    return companyKindOf(c?.name) !== 'kinetic' || !!c?.ffRules || !!c?.ticksOn
  })
}

/** Modules that exist only for Kinetic (NVOCC carrier work, containers, HR, agents). RKS never shows or opens them. */
export const KINETIC_ONLY_PATHS = ['/nvocc', '/mnr', '/hr', '/portal/agent', '/requests', '/master/containers']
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
