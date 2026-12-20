/** Full-width shell (Siddharth, 20 Dec): RKS and Fedrex pages use the whole screen at every desktop size.
 *  Kinetic keeps its old centred 1480 px page until asked otherwise. */
import type { CompanyKind } from '../../lib/company'

export const fullWidthShell = (kind: CompanyKind | string | null | undefined) => kind === 'rks' || kind === 'fedrex'


/* Top bar (Siddharth, 20 Dec): logo and company switcher in the top-left corner; light or dark, warnings, bell and profile in the top-right corner. */
