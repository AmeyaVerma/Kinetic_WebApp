/**
 * REQ-085: the one rule for when a Bill of Lading prints black and white.
 *
 * Original + Scan Copy prints everything black and white (the page must look like
 * a photocopy). Every other combination prints in colour: an Original with the
 * normal print mode, and every non-Original type (Draft, Telex, Seaway) even if
 * Scan was left switched on from an earlier Original (spec F15).
 *
 * Pure on purpose: the screen, the snapshot, the PDF masthead and the backside all
 * ask this one function, and `tests/pdf/colourMode.test.mjs` runs in `npm run check`.
 */
export type BlPrintMode = 'Original' | 'Scan'

export function isMonochromeBl(blType: string | null | undefined, printMode: BlPrintMode | string | null | undefined): boolean {
  return (blType ?? 'Draft') === 'Original' && printMode === 'Scan'
}
