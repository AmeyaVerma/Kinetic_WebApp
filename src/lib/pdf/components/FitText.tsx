import { Text, type TextProps } from '@react-pdf/renderer'
import type { ReactNode } from 'react'
import { breakWider, fitSize, measure, type FontKind } from '../templates/fitText'

/**
 * A <Text> that always stays inside its box, whatever the length of what it prints.
 *
 * Lines still break between words as before. A word that is wider than the whole box on its own (an email, a long
 * reference) is broken inside, with a hyphen at the break, instead of running over the next box; container numbers run
 * together with commas get a space after each comma instead, and a figure too wide for its box shrinks rather than
 * breaking. Ordinary words are never hyphenated. With `one`, the text
 * is first shrunk (down to `min`) until its longest word fits, which suits amounts and weights in narrow columns, and
 * only breaks inside a word if it still does not fit.
 *
 * The box width comes from `bw` (points, inside the padding) or from the text's own `width` style: a number, or a
 * percentage of `pw`, the width of the box it sits in; then a word may also use the padding on the side it grows towards. Font size, weight, family and letter spacing come from the style
 * (`fs` when the size is inherited from the page). Without a width it is a plain <Text>.
 */
type Props = TextProps & { children?: ReactNode; bw?: number; pw?: number; fs?: number; one?: boolean; min?: number }
type St = Record<string, unknown>

const flat = (s: unknown): St =>
  Array.isArray(s) ? Object.assign({}, ...s.map(flat)) : s && typeof s === 'object' ? (s as St) : {}
const num = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' && /^\d+(\.\d+)?(pt)?$/.test(v.trim()) ? parseFloat(v) : 0)
const side = (st: St, kind: 'padding' | 'border', s: 'Left' | 'Right'): number => {
  if (kind === 'padding') return num(st[`padding${s}`] ?? st.paddingHorizontal ?? st.padding)
  const v = st[`border${s}Width`] ?? st[`border${s}`] ?? st.borderWidth ?? st.border
  return typeof v === 'number' ? v : typeof v === 'string' ? parseFloat(v) || 0 : 0
}

/** The width available to the text inside a box styled `st`, or undefined when it cannot be told. */
export function innerWidth(st: St, pw?: number): number | undefined {
  const raw = st.width ?? st.maxWidth
  let w: number | undefined
  if (typeof raw === 'number') w = raw
  else if (typeof raw === 'string' && raw.trim().endsWith('%') && pw) w = (parseFloat(raw) / 100) * pw
  else if (num(raw)) w = num(raw)
  if (w === undefined) return undefined
  return w - side(st, 'padding', 'Left') - side(st, 'padding', 'Right') - side(st, 'border', 'Left') - side(st, 'border', 'Right')
}

const plain = (c: ReactNode): string | null => {
  if (typeof c === 'string' || typeof c === 'number') return String(c)
  if (Array.isArray(c) && c.every((x) => typeof x === 'string' || typeof x === 'number' || x == null || x === false)) return c.filter((x) => x != null && x !== false).join('')
  return null
}

export function FitText({ bw, pw, fs, one, min = 5, style, children, ...rest }: Props) {
  const st = flat(style)
  // A word may run into the box's own padding on the side it grows towards, as it always could, but never past it.
  const right = st.textAlign === 'right'
  const slack = bw === undefined ? 0.9 * side(st, 'padding', right ? 'Left' : 'Right') : 0
  const inner = bw ?? innerWidth(st, pw)
  const width = inner === undefined ? undefined : inner + slack
  if (!width || width <= 0) return <Text style={style} {...rest}>{children}</Text>
  let size = num(st.fontSize) || fs || 8
  const fam = String(st.fontFamily ?? '')
  const bold = /bold/i.test(fam) || Number(st.fontWeight) >= 600
  const font: FontKind = /courier/i.test(fam) ? 'mono' : /helvetica/i.test(fam) ? 'helv' : 'inter'
  const ls = num(st.letterSpacing)
  let text = plain(children)
  let shrunk: St | undefined
  // A figure (an amount, a weight, a count) is never broken inside: when one is too wide for the box the text is
  // shrunk until it fits, as `one` does for every word.
  const figure = (x: string) => /^[-+(]?[\d.,]*\d[\d.,]*[)%]?$/.test(x)
  if (text && (one || text.split(/\s+/).some((x) => figure(x) && measure(x, size, ls, bold, font) > width - slack - 0.5))) {
    // shrink until the longest word (or, without `one`, the longest figure) fits; the value may still wrap between words
    const longest = text.split(/\s+/).filter((x) => one || figure(x)).reduce((a, x) => (measure(x, size, ls, bold, font) > measure(a, size, ls, bold, font) ? x : a), '')
    // (to the box itself, not its padding: a line a little too wide is squeezed together, which reads badly in a figure)
    const s2 = fitSize(longest, width - slack - 0.5, size, ls, bold, min, font)
    if (s2 < size) { size = s2; shrunk = { fontSize: s2 } }
  }
  // a list run together with commas ("ABCU1234567,ABCU1234568") that is too wide for the box gets a space after each
  // comma (not the commas inside a figure), so it wraps between the items rather than inside one
  if (text) {
    const spaced = text.split(/(\s+)/).map((x) => (x.includes(',') && measure(x, size, ls, bold, font) > width - 0.5 ? x.replace(/,(?=[^\s\d])/g, ', ') : x)).join('')
    if (spaced !== text) text = spaced
    else text = null
  }
  return (
    <Text style={shrunk ? ([st, shrunk] as TextProps['style']) : style} hyphenationCallback={breakWider(width - 0.5, size, ls, bold, font)} {...rest}>
      {text ?? children}
    </Text>
  )
}
