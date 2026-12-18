/**
 * "Fewest pages" helpers shared by every generated document (the RKS invoice formats and all Kinetic formats).
 *
 * A document is laid out from estimates (text widths measured with the font's own character widths), so a plan can be
 * a little off. The rule used everywhere: render the plans in order of preference, from fewest pages up, and keep the
 * first one the renderer actually laid out on the pages it was planned for. A page that runs over makes the renderer
 * add one, which the page count shows.
 */

/** Pages in a PDF made by react-pdf (its page objects are written out as plain text). */
export async function pdfPageCount(blob: Blob): Promise<number> {
  const text = new TextDecoder('latin1').decode(await blob.arrayBuffer())
  return (text.match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []).length
}

/** One plan to try: the pages it should take and how to render it. */
export interface PagePlan { pages: number; render: () => Promise<Blob> }

/**
 * Renders the plans in the order given and returns the first whose rendered page count is exactly what it planned.
 * When none comes out as planned, `fallback` (the roomiest plan) is rendered.
 */
export async function firstExactPlan(plans: PagePlan[], fallback: () => Promise<Blob>): Promise<Blob> {
  for (const p of plans) {
    const blob = await p.render()
    if ((await pdfPageCount(blob)) === p.pages) return blob
  }
  return fallback()
}

/**
 * For documents that flow on their own (letters, notices): renders each variant in order of preference (normal spacing
 * first, then tighter) and returns the one with the fewest pages; on a tie the earlier, roomier variant wins. Stops as
 * soon as a variant fits on one page.
 */
export async function fewestPagesOf(variants: (() => Promise<Blob>)[]): Promise<{ blob: Blob; pages: number; index: number }> {
  let best: { blob: Blob; pages: number; index: number } | null = null
  for (let i = 0; i < variants.length; i++) {
    const blob = await variants[i]()
    const pages = await pdfPageCount(blob)
    if (!best || pages < best.pages) best = { blob, pages, index: i }
    if (pages <= 1) break
  }
  if (!best) throw new Error('Nothing to render')
  return best
}
