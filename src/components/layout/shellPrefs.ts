/** Full-width shell (Siddharth, 20 Dec): RKS and Fedrex pages use the whole screen at every desktop size.
 *  Kinetic keeps its old centred 1480 px page until asked otherwise. */
import type { CompanyKind } from '../../lib/company'

export const fullWidthShell = (kind: CompanyKind | string | null | undefined) => kind === 'rks' || kind === 'fedrex'

/** Where profile, notifications, warnings, company and light or dark sit in the top bar.
 *  Siddharth, 20 Dec: "yes left", so they sit on the left beside the logo. Set to false to put them back at the right end. */
export const TOOLS_ON_LEFT = true
