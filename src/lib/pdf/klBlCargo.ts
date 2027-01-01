import type { KlBlCargo } from './blSnapshot'

/*
 * The Kinetic BL's typed text, as on Kinetic's own BLs (Siddharth's BL KLSOHNSA000542, sent 21 Dec).
 * Pure functions with no imports beyond types, so tests run them with plain node.
 */

/*
 * The typed text is Inter (the font the rest of the ERP's documents use), so wrapping is by the real width of each
 * character rather than a character count. Widths are Inter's advance widths in thousandths of the font size, for the
 * characters space (32) to tilde (126); anything else counts as an M so it can never overrun a box.
 */
const INTER_REGULAR = [281, 288, 466, 633, 642, 982, 644, 300, 365, 365, 501, 662, 288, 460, 288, 360, 631, 407, 610, 618, 646, 593, 620, 566, 619, 620, 288, 302, 662, 662, 662, 511, 966, 690, 654, 730, 722, 601, 590, 746, 743, 269, 571, 672, 565, 903, 753, 765, 639, 765, 644, 642, 646, 744, 690, 985, 682, 679, 629, 365, 360, 365, 471, 456, 323, 562, 612, 571, 612, 583, 370, 613, 591, 242, 242, 549, 242, 876, 591, 600, 612, 612, 376, 528, 327, 591, 562, 818, 546, 562, 552, 426, 333, 426, 662]
const INTER_BOLD = [237, 338, 552, 649, 655, 1016, 672, 339, 377, 377, 559, 679, 334, 468, 334, 388, 674, 431, 630, 646, 676, 622, 649, 582, 651, 649, 334, 343, 679, 679, 679, 560, 1016, 747, 662, 740, 722, 607, 587, 750, 747, 281, 584, 719, 565, 932, 762, 771, 648, 777, 657, 655, 667, 732, 747, 1038, 738, 731, 664, 377, 388, 377, 487, 476, 365, 581, 630, 588, 630, 596, 398, 632, 623, 271, 271, 580, 271, 913, 623, 613, 630, 630, 407, 560, 366, 623, 600, 850, 580, 602, 573, 469, 372, 469, 679]

/** Size of the typed text, in points. */
export const KL_TEXT_SIZE = 7

/** Width of `text` in points at `size`, in Inter Regular or Bold. */
export function textWidth(text: string, size = KL_TEXT_SIZE, bold = false): number {
  const w = bold ? INTER_BOLD : INTER_REGULAR
  let units = 0
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 77
    units += c >= 32 && c < 127 ? w[c - 32] : w[77 - 32]
  }
  return (units * size) / 1000
}

/** Room for text in each box, in points, between the box's left text edge and its right border (less 3pt). */
export const KL_WRAP = { party: 270, goods: 258, marks: 108, agent: 280, place: 118, other: 344 } as const

/**
 * Word wrap to `width` points, keeping the line breaks already in the text. A word wider than a line is cut, so text never
 * runs over a box's border.
 */
export function wrapText(text: string | null | undefined, width: number, size = KL_TEXT_SIZE, bold = false): string[] {
  const fits = (t: string) => textWidth(t, size, bold) <= width
  const out: string[] = []
  for (const raw of (text ?? '').replace(/\r/g, '').split('\n')) {
    const words = raw.trim().split(/\s+/).filter(Boolean)
    if (!words.length) {
      out.push('')
      continue
    }
    let line = ''
    for (let w of words) {
      while (!fits(w)) {
        if (line) {
          out.push(line)
          line = ''
        }
        let n = w.length
        while (n > 1 && !fits(w.slice(0, n))) n--
        out.push(w.slice(0, n))
        w = w.slice(n)
      }
      if (!line) line = w
      else if (fits(line + ' ' + w)) line += ' ' + w
      else {
        out.push(line)
        line = w
      }
    }
    if (line) out.push(line)
  }
  while (out.length && out[0] === '') out.shift()
  while (out.length && out[out.length - 1] === '') out.pop()
  return out
}

/**
 * A party box: the name as on the booking, then the party's address from the Parties master, wrapped to the box.
 * When the booking's text already has more than one line it is printed as typed (someone wrote the address in).
 * TO ORDER and SAME AS CONSIGNEE never take an address.
 */
export function partyBlock(name: string, address?: string | null): string {
  const n = (name ?? '').trim()
  if (!n) return ''
  if (n.includes('\n') || /^(to\s+order|same\s+as\s+consignee)$/i.test(n)) return wrapText(n, KL_WRAP.party).join('\n')
  // Line breaks in the master's address are kept, as the real BLs keep them; runs of spaces are not.
  const addr = (address ?? '')
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
  // The master's address sometimes starts with the name again (agents especially); print it once.
  const body = addr.toUpperCase().startsWith(n.toUpperCase()) ? addr.slice(n.length).replace(/^[\s,.-]+/, '') : addr
  return wrapText([n, body].filter(Boolean).join('\n'), KL_WRAP.party).join('\n')
}

const weight = (v: number) => (v > 0 ? v.toFixed(3) : '')
const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/,/g, ''))
  return Number.isFinite(n) ? n : 0
}

/** "20GP", "20 ft dry", "40' HC" -> { size: '20', type: 'GP' }. */
export function sizeAndType(raw: string | null | undefined): { size: string; type: string } {
  const s = (raw ?? '').trim().toUpperCase()
  const m = /^(\d{2})\s*(?:FT|'|FEET)?\s*(.*)$/.exec(s)
  if (!m) return { size: '', type: s }
  const t = m[2].replace(/\bDRY\b|\bSTANDARD\b/, 'GP').trim()
  return { size: m[1], type: t }
}

export interface KlCargoInput {
  containers: { containerNo?: string | null; containerType?: string | null; sealNo?: string | null; grossWeight?: unknown; noOfPkgs?: unknown }[]
  /** The booking's own container type, used when a row has none. */
  bookingType?: string | null
  /** Fleet master size-type by container number ("GLDU2315538" -> "20HD"), as the real BL prints on each box. */
  fleetTypes?: Record<string, string>
  goods?: string | null
  hsCodes?: string[]
  freeDaysDest?: number | null
  /** only when the booking's container types have different days: each with its own (owner, 26 Dec) */
  freeDaysMixed?: { label: string; d: number }[] | null
  pod?: string | null
}

/** Size and type of a fleet container as the BL prints it: 20 and HD make 20HD; a type that carries its size already (40RF) stays as it is. */
export function fleetType(size: string | null | undefined, type: string | null | undefined): string | null {
  const s = (size ?? '').replace(/\D/g, ''), t = (type ?? '').trim().toUpperCase()
  return !s || !t ? null : t.startsWith(s) ? t : s + t
}

/** The cargo block as Kinetic prints it. */
export function klCargo(input: KlCargoInput): KlBlCargo {
  const rows = input.containers.filter((c) => (c.containerNo ?? '').trim() !== '')
  const boxes = rows.map((c) => {
    const no = (c.containerNo ?? '').trim().toUpperCase()
    const st = sizeAndType(c.containerType || input.bookingType)
    return {
      no,
      sizeType: input.fleetTypes?.[no] ?? (st.size + st.type),
      seal: (c.sealNo ?? '').trim().toUpperCase(),
      gross: weight(num(c.grossWeight)),
      pkgs: num(c.noOfPkgs) > 0 ? String(num(c.noOfPkgs)) : '',
    }
  })
  // "3x20' GP CONTAINER/S": counted from the booking's types, in the order they first appear.
  const counts = new Map<string, number>()
  for (const c of rows) {
    const st = sizeAndType(c.containerType || input.bookingType)
    const key = (st.size ? st.size + "' " : '') + st.type
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const header = [...counts.entries()].map(([k, n]) => n + 'x' + k + ' CONTAINER/S')
  const clauses: string[] = []
  // a tank container is charged per tank, a dry box or a reefer per container
  const unit = rows.length && rows.every((c) => /\bTK|TANK|^T\d/.test(sizeAndType(c.containerType || input.bookingType).type)) ? 'TANK' : 'CONTAINER'
  const days = num(input.freeDaysDest)
  const pod = (input.pod ?? '').trim().toUpperCase()
  const said = input.freeDaysMixed?.length ? input.freeDaysMixed.map((x) => x.d + ' FREE DAYS FOR ' + x.label.toUpperCase()).join(' AND ') : days + ' FREE DAYS'
  if ((days > 0 || input.freeDaysMixed?.length) && pod)
    clauses.push(
      ...wrapText(
        said + ' TO DISCHARGE AT ' + pod +
          ' & THEREAFTER DEMURRAGE / DETENTION CHARGES AS PER TARIFF /PER DAY/ PER ' + unit + ' INCLUDING DAY OF VESSEL ARRIVAL',
        KL_WRAP.goods,
      ),
    )
  clauses.push(...wrapText('CARRIER OR ITS AGENT IS NOT RESPONSIBLE FOR ACCIDENTAL LOSS/DAMAGE/THEFT OR NON DELIVERY OF CARGO', KL_WRAP.goods))
  return {
    boxes,
    header,
    goods: wrapText(input.goods, KL_WRAP.goods),
    hs: (input.hsCodes ?? []).filter(Boolean).map((h) => 'HS CODE- ' + h),
    clauses,
  }
}

/** The fixed lines under the container header, as typed on every Kinetic BL. */
export const KL_SAID_TO_CONTAIN = ['SAID TO CONTAIN', 'SHIPPER`S LOAD STOW, WEIGH, SEAL AND COUNT']

/** The middle column of the cargo block, line by line, blank lines included, exactly as the real BL spaces it. */
export function klMiddleLines(k: KlBlCargo): string[] {
  if (k.middle) return [...k.middle]
  const out = [...k.header, ...KL_SAID_TO_CONTAIN, '']
  if (k.goods.length) out.push(...k.goods, '', '')
  if (k.hs.length) out.push(...k.hs, '', '')
  out.push(...k.clauses)
  return out
}

/** The left column: per container, number and type, seal, weight and packages, then a blank line. */
export function klBoxLines(k: KlBlCargo): string[][] {
  return k.boxes.map((b) =>
    [b.no + (b.sizeType ? ' ' + b.sizeType : ''), b.seal ? 'SEAL ' + b.seal : '', b.gross ? 'GROSS WT ' + b.gross : '', b.pkgs ? 'PKG ' + b.pkgs : ''].filter(Boolean),
  )
}

/**
 * The delivery agent when the booking names none and the goods are delivered in India: Kinetic itself, as typed on
 * Kinetic's import BLs.
 */
export const KL_SELF_DELIVERY_AGENT = [
  'KINETIC INTERNATIONAL LOGISTICS PRIVATE LIMITED',
  'Crescent Business Square, Office No.1009, 10th floor, Opp Gundecha',
  'Onclave, Kherani Road, Saki Naka, Andheri East, Mumbai 400072.',
  'MUMBAI',
  'Mob: +91 8655944515',
  'E-Mail: doc@kintlog.com, ceo@kintlog.com',
].join('\n')
