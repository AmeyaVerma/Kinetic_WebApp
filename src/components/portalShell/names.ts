import { PORTAL_SITES } from '../../lib/portalHost'
import type { CompanyKind } from '../../lib/company'

/** The company's name in a sentence, the same on every portal page. */
export const shortName = (company: CompanyKind): string => (company === 'rks' ? 'RKS' : company === 'kinetic' ? 'Kinetic' : PORTAL_SITES[company].name)
/** The SI is asked for and sent under more than one name; the same test as _kl_is_si in SQL 3822. */
export const isSiPaper = (docType: string): boolean => /shipping instruction|^si\b/i.test(docType)
/** Shared wording written for RKS, in Kinetic's words. */
export const blWords = (company: CompanyKind, text: string): string => (company === 'kinetic' ? text.replace(/\bHBL\b/g, 'BL') : text)
/** Kinetic makes its own BL on table bookings, so its portal says BL draft for both trades. */
export const draftName = (company: CompanyKind): string => (company === 'kinetic' ? 'BL draft' : 'HBL draft')
