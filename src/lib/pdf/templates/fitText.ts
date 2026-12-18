/**
 * Helpers that keep printed text inside its box on the invoice and note PDFs.
 *
 * - `breakWider(width, size)` goes on a <Text> as its hyphenationCallback. Lines break between words as before; only a
 *   word that is wider than the whole box on its own (a long BL number, an email, characters with no spaces) may be
 *   broken inside, with a hyphen at the break. Every other word is left whole, so ordinary text is never hyphenated.
 * - `fitSize` shrinks a one-line value (an amount, a SAC code) so it stays inside its column instead of spilling into the
 *   next one.
 *
 * Widths come from the fonts' own character widths (Inter, Helvetica, and Courier for the BL's typed values). The other
 * PDFs use the same helpers through components/FitText.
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

// Advance widths in 1/1000 em of the characters in METRIC_CHARS: Inter regular / bold (measured from public/fonts with
// fontkit) and Helvetica regular / bold (the standard PDF font metrics). Used to tell whether a word fits its box.
const METRIC_CHARS = " !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~·—–→×₹’‘“”…•"
const METRICS = {
  inter: ["281,288,466,633,642,982,644,300,365,365,501,662,288,460,288,360,631,407,610,618,646,593,620,566,619,620,288,302,662,662,662,511,966,690,654,730,722,601,590,746,743,269,571,672,565,903,753,765,639,765,644,642,646,744,690,985,682,679,629,365,360,365,471,456,323,562,612,571,612,583,370,613,591,242,242,549,242,876,591,600,612,612,376,528,327,591,562,818,546,562,552,426,333,426,662,288,1000,500,656,662,656,261,261,440,440,864,563", "237,338,552,649,655,1016,672,339,377,377,559,679,334,468,334,388,674,431,630,646,676,622,649,582,651,649,334,343,679,679,679,560,1016,747,662,740,722,607,587,750,747,281,584,719,565,932,762,771,648,777,657,655,667,732,747,1038,738,731,664,377,388,377,487,476,365,581,630,588,630,596,398,632,623,271,271,580,271,913,623,613,630,630,407,560,366,623,600,850,580,602,573,469,372,469,679,334,1000,500,656,679,656,311,311,540,532,1002,474"],
  helv: ["278,278,355,556,556,889,667,222,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,222,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,278,1000,556,600,584,600,222,222,333,333,1000,350", "278,333,474,556,556,889,722,278,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,278,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,278,1000,556,600,584,600,278,278,500,500,1000,350"],
}
export type FontKind = 'inter' | 'helv' | 'mono'
const tables = new Map<string, Map<string, number>>()
const table = (kind: 'inter' | 'helv', bold: boolean): Map<string, number> => {
  const key = kind + (bold ? 'b' : 'r')
  let t = tables.get(key)
  if (!t) {
    const nums = METRICS[kind][bold ? 1 : 0].split(',').map(Number)
    t = new Map(Array.from(METRIC_CHARS).map((c, i) => [c, nums[i] / 1000]))
    tables.set(key, t)
  }
  return t
}
/**
 * Printed width of `text` in points, from the font's own character widths (kerning aside). Courier, the typewriter
 * face of the BL, is 0.6 em a character; a character outside the tables counts as 0.75 em.
 */
export function measure(text: string, size: number, letterSpacing = 0, bold = false, font: FontKind = 'inter', tnum = false): number {
  const t = font === 'mono' ? null : table(font, bold)
  let em = 0
  let n = 0
  for (const ch of text) { em += (tnum && font === 'inter' ? tnumEm(ch, bold) : null) ?? (t ? (t.get(ch) ?? 0.75) : 0.6); n++ }
  return em * size + letterSpacing * n
}

/**
 * Inter with tabular figures (the 'tnum' feature, `TNUM` below): every digit and the minus take the same width, and
 * comma and full stop a narrow one, so amounts stacked in a column line up digit for digit (measured with fontkit).
 */
const tnumEm = (ch: string, bold: boolean): number | null => {
  if ((ch >= '0' && ch <= '9') || ch === '-') return bold ? 0.646 : 0.648
  if (ch === ',' || ch === '.') return 0.269
  return null
}
/** Style for amounts: tabular figures, so the digits of amounts printed one under another line up. */
export const TNUM = { fontFeatureSettings: ['tnum'] } as { fontFeatureSettings: ['tnum'] }

/** A rough printed width of `text` (Inter, rounded up); the invoice sizes its columns from it. */
export const textWidth = (text: string, size: number, letterSpacing = 0, bold = false): number =>
  Array.from(text).reduce((a, ch) => a + em(ch, bold) * size + letterSpacing, 0)

/**
 * Hyphenation callback for a text box `width` points wide at font `size`: a word that cannot fit on one line of the box
 * gets a break point between every two characters; any other word stays whole.
 */
export const breakWider = (width: number, size: number, letterSpacing = 0, bold = false, font: FontKind = 'inter') => (word: string | null): string[] => {
  if (!word) return []
  if (measure(word, size, letterSpacing, bold, font) <= width) return [word]
  // a break point between every two characters, except next to a hyphen the word already has (that would print two)
  const parts: string[] = []
  for (const ch of word) {
    const last = parts.length - 1
    if (last >= 0 && (ch === '-' || parts[last].endsWith('-'))) parts[last] += ch
    else parts.push(ch)
  }
  return parts
}

/** The font size that keeps `text` on one line within `width` points: `size` when it fits, smaller (down to `min`) when not. */
export function fitSize(text: string, width: number, size: number, letterSpacing = 0, bold = false, min = 4.5, font: FontKind = 'inter', tnum = false): number {
  const wd = measure(text, size, letterSpacing, bold, font, tnum)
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
