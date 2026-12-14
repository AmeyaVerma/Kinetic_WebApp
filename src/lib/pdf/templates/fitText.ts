/**
 * Helpers that keep printed text inside its box on the invoice and note PDFs.
 *
 * - `breakWider(width, size)` goes on a <Text> as its hyphenationCallback. Lines break between words as before; only a
 *   word that is wider than the whole box on its own (a long BL number, an email, characters with no spaces) may be
 *   broken inside, with a hyphen at the break. Every other word is left whole, so ordinary text is never hyphenated.
 * - `fitSize` shrinks a one-line value (an amount, a SAC code) so it stays inside its column instead of spilling into the
 *   next one.
 *
 * Widths come from Inter's own glyph widths (Helvetica is a little narrower, so it errs on the safe side there).
 */

// Inter advance widths in em, regular / bold, measured from public/fonts with fontkit
const DIGIT: Record<string, [number, number]> = {
  0: [0.631, 0.674], 1: [0.407, 0.431], 2: [0.61, 0.63], 3: [0.618, 0.646], 4: [0.646, 0.676],
  5: [0.593, 0.622], 6: [0.62, 0.649], 7: [0.566, 0.582], 8: [0.619, 0.651], 9: [0.62, 0.649],
}
const em = (ch: string, bold: boolean): number => {
  const d = DIGIT[ch]
  if (d) return d[bold ? 1 : 0]
  if (ch === ',' || ch === '.' || ch === ':' || ch === ';' || ch === "'" || ch === ' ') return bold ? 0.334 : 0.288
  if (ch === '%' || ch === '@') return 1.02
  if (ch === 'W' || ch === 'M' || ch === 'm' || ch === 'w') return 0.95
  if (/[A-Z]/.test(ch)) return bold ? 0.72 : 0.7
  if (/[a-z]/.test(ch)) return bold ? 0.58 : 0.555
  if (ch === '-' || ch === '(' || ch === ')' || ch === '/' || ch === '×') return 0.45
  return 0.7
}

/** Printed width of `text` in points at `size`, with `letterSpacing` added after each character. */
export const textWidth = (text: string, size: number, letterSpacing = 0, bold = false): number =>
  Array.from(text).reduce((a, ch) => a + em(ch, bold) * size + letterSpacing, 0)

/**
 * Hyphenation callback for a text box `width` points wide at font `size`: a word that cannot fit on one line of the box
 * gets a break point between every two characters; any other word stays whole.
 */
export const breakWider = (width: number, size: number, letterSpacing = 0, bold = false) => (word: string | null): string[] => {
  if (!word) return []
  return textWidth(word, size, letterSpacing, bold) > width ? Array.from(word) : [word]
}

/** The font size that keeps `text` on one line within `width` points: `size` when it fits, smaller (down to `min`) when not. */
export function fitSize(text: string, width: number, size: number, letterSpacing = 0, bold = false, min = 4.5): number {
  const wd = textWidth(text, size, letterSpacing, bold)
  if (wd <= width) return size
  // letter spacing does not shrink with the font, so take it off before scaling
  const ls = letterSpacing * Array.from(text).length
  const scaled = (size * Math.max(0, width - ls)) / Math.max(1, wd - ls)
  return Math.max(min, Math.floor(scaled * 10) / 10)
}

/**
 * Sizes an item table's columns to what they hold. Each column wants its sample width, or more when its heading or its
 * widest value needs it (plus `pad` for the cell padding), up to 1.4 times its sample width so one odd value cannot take
 * over the table; the Description column takes whatever is left. When that leaves Description narrower than `descMin`,
 * the other columns give back their spare room first (down to what their content needs), and only then shrink
 * together, with their values shrinking to fit.
 */
export function sizeColumns<C extends { key: string; w: number }>(cols: C[], need: (c: C) => number, total = 522, descKey = 'name', descMin = 100, pad = 8): C[] {
  const others = cols.filter((c) => c.key !== descKey)
  const tight = others.map((c) => Math.min(need(c) + pad, c.w * 1.4))
  const want = others.map((c, i) => Math.max(c.w, tight[i]))
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0)
  const room = total - descMin
  let widths: number[]
  if (sum(want) <= room) widths = want
  else if (sum(tight) <= room) {
    // give back spare room in proportion, so Description lands exactly on its minimum
    const k = (room - sum(tight)) / Math.max(1, sum(want) - sum(tight))
    widths = want.map((wv, i) => tight[i] + (wv - tight[i]) * k)
  } else widths = tight.map((t) => (t * room) / sum(tight))
  others.forEach((c, i) => { c.w = widths[i] })
  const desc = cols.find((c) => c.key === descKey)
  if (desc) desc.w = total - sum(widths)
  return cols
}
