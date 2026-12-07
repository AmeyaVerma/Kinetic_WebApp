/**
 * 7 Dec (Phase 36): the pure part of the BL reader (no imports, so it can be tested on real PDFs outside the app).
 * Text items (from pdf.js) → lines → cells; then each field by its printed label, plus containers, seals, packages and weight.
 */
export interface BlRead {
  bl_no?: string | null; shipper?: string | null; consignee?: string | null; notify_party?: string | null
  vessel?: string | null; voyage?: string | null; pol?: string | null; pod?: string | null
  packages?: string | null; gross_weight_kg?: string | null; delivery_agent?: string | null; origin_agent?: string | null
  containers: { no: string; seal?: string | null }[]
  _scanned?: boolean
}
export type BlField = Exclude<keyof BlRead, 'containers' | '_scanned'>
export interface TextItem { str?: string; transform?: number[]; width?: number }

const DEFAULT_LABELS: Record<BlField, string[]> = {
  bl_no: ['B/L NO', 'B/L NUMBER', 'BILL OF LADING NO', 'BILL OF LADING NUMBER', 'BL NO', 'HBL NO', 'MBL NO', 'B/L NO.'],
  shipper: ['SHIPPER', 'SHIPPER/EXPORTER', 'EXPORTER'],
  consignee: ['CONSIGNEE'],
  notify_party: ['NOTIFY PARTY', 'NOTIFY'],
  vessel: ['OCEAN VESSEL', 'VESSEL NAME', 'VESSEL'],
  voyage: ['VOYAGE NO', 'VOYAGE', 'VOY NO', 'VOY.'],
  pol: ['PORT OF LOADING', 'LOADING PORT', 'POL'],
  pod: ['PORT OF DISCHARGE', 'DISCHARGE PORT', 'POD'],
  packages: ['NO. OF PACKAGES', 'NUMBER OF PACKAGES', 'TOTAL PACKAGES', 'PACKAGES'],
  gross_weight_kg: ['GROSS WEIGHT', 'GROSS WT', 'G.W.'],
  delivery_agent: ['FOR DELIVERY OF GOODS PLEASE APPLY TO', 'FOR DELIVERY PLEASE APPLY TO', 'DELIVERY AGENT', 'AGENT AT DESTINATION', 'DESTINATION AGENT', 'AGENT AT PORT OF DISCHARGE'],
  origin_agent: ['ORIGIN AGENT', 'AGENT AT ORIGIN', 'AGENT AT PORT OF LOADING', 'FORWARDING AGENT', 'FORWARDER', 'FREIGHT FORWARDER'],
}

export interface Cell { x: number; text: string }
export interface Line { y: number; cells: Cell[]; text: string }

const up = (s: string) => s.toUpperCase()
const meaningful = (s: string) => (s.match(/[A-Za-z0-9]/g) ?? []).length >= 3

/** The value printed after a label: the rest of the label's cell, else the nearest cell below it (same column). */
function byLabel(lines: Line[], labels: string[]): { value: string; label: string } | null {
  for (const label of labels) {
    const L = up(label)
    for (let i = 0; i < lines.length; i++) {
      for (const cell of lines[i].cells) {
        const pos = up(cell.text).indexOf(L)
        if (pos < 0) continue
        // A label heads its cell ("PORT OF LOADING"), or is followed by a colon ("… B/L NO: X"). Whole words only ("POL" is not
        // "POLICY"), and fine print such as "SHIPPER'S LOAD, STOW" or "OF VESSEL ARRIVAL" is not a label.
        const after = cell.text.slice(pos + L.length)
        if (/^[A-Z]/i.test(after) || /^\s*['`’]/.test(after) || /^\s+[a-z]/.test(after)) continue   // "Consignee in accordance with…" is terms text
        if (pos > 0 && !/^\s*(NO\.?\s*)?[:#]/i.test(after)) continue
        const rest = cell.text.slice(pos + L.length).replace(/^[\s:.#\-/)(]+/, '').replace(/^(NO\.?|NUMBER)\s*[:.]?\s*/i, '').trim()
        if (meaningful(rest)) return { value: rest, label }
        for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) {
          const below = lines[j].cells.filter((c) => Math.abs(c.x - cell.x) < 60 && meaningful(c.text))
          if (below.length) return { value: below[0].text, label }
        }
      }
    }
  }
  return null
}

const CONTAINER = /\b([A-Z]{3}[UJZ])\s?(\d{6})\s?-?\s?(\d)\b/g

/** hints.blNo: the booking's own HBL/MBL number; when no label is printed as text, the BL number is taken if it appears anywhere. */
export function parseBl(lines: Line[], extraLabels: Partial<Record<BlField, string[]>> = {}, hints: { blNo?: string | null } = {}): { read: BlRead; used: Partial<Record<BlField, string>> } {
  const read: BlRead = { containers: [] }
  const used: Partial<Record<BlField, string>> = {}
  const front = lines.filter((l) => l.y > -20000)   // labels: page 1 only (later pages are terms and container riders)
  for (const f of Object.keys(DEFAULT_LABELS) as BlField[]) {
    const hit = byLabel(front,[...(extraLabels[f] ?? []), ...DEFAULT_LABELS[f]])
    if (hit) { read[f] = hit.value; used[f] = hit.label }
  }
  // the BL number is one token
  if (read.bl_no) read.bl_no = read.bl_no.match(/[A-Z0-9][A-Z0-9\-/]{4,}/i)?.[0] ?? read.bl_no
  // "VESSEL / VOYAGE" printed together: "MSC ANNA / 412W"
  if (read.vessel && !read.voyage && read.vessel.includes('/')) { const [v, voy] = read.vessel.split('/'); read.vessel = v.trim(); read.voyage = voy.trim() }
  const all = lines.map((l) => l.text).join('\n')
  const tight = (x: string) => x.toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (!read.bl_no && hints.blNo && tight(hints.blNo).length >= 5 && tight(all).includes(tight(hints.blNo))) read.bl_no = hints.blNo
  // packages and weight: from their label when it carries a number, else from the text ("120 PACKAGES", the largest "… KGS")
  const num = (s?: string | null) => s?.match(/\d[\d,]*(\.\d+)?/)?.[0] ?? null
  read.packages = num(read.packages) ?? all.match(/(\d[\d,]*)\s*(PACKAGES|PKGS|CARTONS|CTNS|PALLETS|BAGS|DRUMS|BUNDLES|CASES|PCS|PIECES|BLOCKS|SLABS)\b/i)?.[1] ?? all.match(/\bPKGS?\.?\s*:?\s*(\d[\d,]*)/i)?.[1] ?? null
  if (!num(read.gross_weight_kg)) {
    const kgs = [...all.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(?:KGS|KG|KILOS)\b/gi)].map((m) => parseFloat(m[1].replace(/,/g, ''))).filter((n) => n > 0)
    read.gross_weight_kg = kgs.length ? String(Math.max(...kgs)) : null
  } else read.gross_weight_kg = num(read.gross_weight_kg)
  // containers and seals: each container number, and a seal written next to it ("SEAL: 123", "MSKU1234567/ML123456")
  const seen = new Set<string>()
  const SEAL = /SEAL(?:\s*NO\.?)?[\s:#.]*([A-Z0-9-]{4,})/
  const isContainer = (t: string) => new RegExp(CONTAINER.source).test(t)
  for (const [i, l] of lines.entries()) {
    for (const m of l.text.toUpperCase().matchAll(CONTAINER)) {
      const no = m[1] + m[2] + m[3]
      if (seen.has(no)) continue
      seen.add(no)
      const after = l.text.toUpperCase().slice((m.index ?? 0) + m[0].length)
      // a seal on the same line, or on the next line in the same column ("TGHU3970206 20HD" / "SEAL PSA45538")
      const cellX = l.cells.find((c) => c.text.toUpperCase().includes(m[1]))?.x ?? 0
      const below = lines[i + 1]?.cells.find((c) => Math.abs(c.x - cellX) < 40)?.text.toUpperCase() ?? ''
      const seal = after.match(SEAL)?.[1] ?? after.match(/^\s*\/\s*([A-Z0-9-]{4,})/)?.[1] ?? (isContainer(below) ? null : below.match(SEAL)?.[1]) ?? null
      read.containers.push({ no, seal })
    }
  }
  return { read, used }
}


/** One page's pdf.js text items → lines (same y, top first) → cells (split where the gap is wide, i.e. another column). */
export function linesFromItems(raw: TextItem[], page: number): Line[] {
  const items = raw.filter((i) => i.str && i.str.trim() && i.transform)
    .map((i) => ({ x: i.transform![4], y: Math.round(i.transform![5]) - page * 10000, w: i.width ?? 0, s: i.str! }))
  const rows = new Map<number, typeof items>()
  for (const it of items) {
    const key = [...rows.keys()].find((k) => Math.abs(k - it.y) <= 2) ?? it.y
    rows.set(key, [...(rows.get(key) ?? []), it])
  }
  const out: Line[] = []
  for (const [y, row] of [...rows.entries()].sort((a, b) => b[0] - a[0])) {
    row.sort((a, b) => a.x - b.x)
    const cells: Cell[] = []
    let end = -1e9
    for (const it of row) {
      if (cells.length && it.x - end < 12) cells[cells.length - 1].text += (it.x - end > 1.5 ? ' ' : '') + it.s
      else cells.push({ x: it.x, text: it.s })
      end = it.x + it.w
    }
    cells.forEach((c) => { c.text = c.text.replace(/\s+/g, ' ').trim() })
    out.push({ y, cells, text: cells.map((c) => c.text).join('  ') })
  }
  return out
}
