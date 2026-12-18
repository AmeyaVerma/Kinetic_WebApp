/** The two companies the ERP runs (and Fedrex). Kept in a file of its own, with no store import, so plain helpers and offline tests can use it. */
export type CompanyKind = 'kinetic' | 'rks' | 'fedrex'

export const companyKindOf = (name: string | null | undefined): CompanyKind => (/^rks/i.test(name ?? '') ? 'rks' : /^fedrex/i.test(name ?? '') ? 'fedrex' : 'kinetic')
