/** Full-width shell (Siddharth, 20 Dec): RKS and Fedrex pages use the whole screen at every desktop size.
 *  Kinetic joined 21 Dec ("make Kinetic match RKS in full"). */
import type { CompanyKind } from '../../lib/company'

export const fullWidthShell = (kind: CompanyKind | string | null | undefined) => kind === 'rks' || kind === 'fedrex' || kind === 'kinetic' // Kinetic too (21 Dec)


/* Top bar (Siddharth, 20 Dec): logo and company switcher in the top-left corner; light or dark, warnings, bell and profile in the top-right corner. */
