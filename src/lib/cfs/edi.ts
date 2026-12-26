import { cleanContainer, validContainer } from './boxNo.ts'

/**
 * Reads the container list out of whatever a shipping line sends: an EDIFACT message (COPRAR, BAPLIE, COPARN), the Customs IGM text file, a delimited text file or an
 * Excel sheet. No line has given its layout yet, so it is tolerant: every number that passes the container pattern becomes a row and size, seal and weight are taken
 * only where they are certain. The person checks the list before it goes on the job order.
 */
export interface EdiBox { container_no: string; size: string | null; ctype: string | null; seal_no: string | null; weight: number | null; packages: number | null }
export interface EdiRead { kind: 'EDIFACT' | 'Customs IGM' | 'Table' | 'Text'; boxes: EdiBox[]; repeated: string[]; vessel: string | null; voyage: string | null; bl: string | null; igm_no: string | null; igm_date: string | null }

/** 22G1, 2210, 45G1, 4510, L5G1 … or 20GP, 40HC. Returns the size and type words the Fedrex list uses. */
export function isoSize(code: string | null | undefined): { size: string | null; ctype: string | null } {
  const c = (code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  const plain = c.match(/^(20|40|45)(GP|DV|DC|ST|SD|HC|HQ|RF|RH|OT|FR|TK)?$/)
  const word = (t: string | undefined) => (t ? ({ GP: 'GP', DV: 'GP', DC: 'GP', ST: 'GP', SD: 'GP', HC: 'HC', HQ: 'HC', RF: 'RF', RH: 'RF', OT: 'OT', FR: 'FR', TK: 'TK' } as Record<string, string>)[t] : null) ?? null
  if (plain) return { size: plain[1], ctype: word(plain[2]) }
  const iso = c.match(/^([24L])([0-9])([GRUPTVHSB0-9])[0-9A-Z]$/)
  if (!iso) return { size: null, ctype: null }
  const size = iso[1] === '2' ? '20' : iso[1] === '4' ? '40' : '45'
  const t = iso[3]
  const ctype = t === 'R' || t === '3' || t === 'H' ? 'RF' : t === 'U' || t === '5' ? 'OT' : t === 'P' || t === '6' ? 'FR' : t === 'T' || t === '7' ? 'TK' : iso[1] !== '2' && ['5', '6'].includes(iso[2]) ? 'HC' : 'GP'
  return { size, ctype }
}
const num = (v: string | null | undefined) => { const n = Number((v ?? '').replace(/,/g, '').trim()); return (v ?? '').trim() && Number.isFinite(n) && n > 0 ? n : null }

function collect(list: EdiBox[]) {
  const m = new Map<string, EdiBox>(); const repeated = new Set<string>()
  for (const b of list) {
    const no = cleanContainer(b.container_no); if (!validContainer(no)) continue
    const old = m.get(no)
    if (!old) { m.set(no, { ...b, container_no: no }); continue }
    repeated.add(no)
    m.set(no, { container_no: no, size: old.size ?? b.size, ctype: old.ctype ?? b.ctype, seal_no: old.seal_no ?? b.seal_no, weight: old.weight ?? b.weight, packages: old.packages ?? b.packages })
  }
  return { boxes: [...m.values()], repeated: [...repeated] }
}
const none = { vessel: null, voyage: null, bl: null, igm_no: null, igm_date: null }

function edifact(text: string): EdiRead {
  const una = text.match(/UNA(.)(.)(.)(.)(.)(.)/)
  const comp = una?.[1] ?? ':', el = una?.[2] ?? '+', esc = una?.[4] ?? '?', end = una?.[6] ?? "'"
  const cut = (s: string, sep: string) => { const out: string[] = ['']; for (let i = 0; i < s.length; i++) { if (s[i] === esc && i + 1 < s.length) { out[out.length - 1] += s[i] + s[++i] } else if (s[i] === sep) out.push(''); else out[out.length - 1] += s[i] } return out }
  const un = (s: string | undefined) => (s ?? '').split(esc).join('').trim()
  const body = una ? text.slice(text.indexOf('UNA') + 9) : text
  const segs = cut(body.replace(/[\r\n]+/g, ''), end).map((s) => cut(s.trim(), el).map((e) => cut(e, comp)))
  const boxes: EdiBox[] = []; let cur: EdiBox | null = null; let pend: { weight: number | null; bl: string | null } = { weight: null, bl: null }
  let vessel: string | null = null, voyage: string | null = null; const bls = new Set<string>()
  // BAPLIE says the weight before the box, the others after it
  const baplie = /BAPLIE/.test(text.slice(0, 600))
  for (const s of segs) {
    const tag = s[0]?.[0]
    if (tag === 'EQD' && un(s[1]?.[0]) === 'CN') { cur = { container_no: un(s[2]?.[0]), ...isoSize(un(s[3]?.[0])), seal_no: null, weight: baplie ? pend.weight : null, packages: null }; boxes.push(cur); pend = { weight: null, bl: null } }
    else if (tag === 'LOC' && un(s[1]?.[0]) === '147') { cur = null }
    else if (tag === 'MEA') { const q = un(s[2]?.[0]); const u = un(s[3]?.[0]); const w = num(un(s[3]?.[1])); if (w && (/^(G|AAE|AET|VGM|WT|T)$/.test(q) || un(s[1]?.[0]) === 'WT') && /KG|TNE|^$/.test(u)) { const kg = u === 'TNE' ? w * 1000 : w; if (cur) cur.weight = cur.weight ?? kg; else pend.weight = kg } }
    else if (tag === 'SEL' && cur) cur.seal_no = cur.seal_no ?? (un(s[1]?.[0]) || null)
    else if (tag === 'TDT' && !voyage) { voyage = un(s[2]?.[0]) || null; const v = s[8] ?? s.at(-1); vessel = un(v?.[3]) || null }
    else if (tag === 'RFF' && un(s[1]?.[0]) === 'BM') { const b = un(s[1]?.[1]); if (b) bls.add(b) }
  }
  return { kind: 'EDIFACT', ...collect(boxes), ...none, vessel, voyage, bl: bls.size === 1 ? [...bls][0] : null }
}

const HEAD: [keyof EdiBox, RegExp][] = [['container_no', /cont(ainer|r)?\.?\s*(no|num|#|id)|^cont(ainer|r)?$/i], ['seal_no', /seal/i], ['weight', /(gross|cargo|vgm|net)?\s*(weight|wt)/i], ['packages', /pack|pkg/i], ['size', /size|iso/i], ['ctype', /^(cont(ainer)?\s*)?type$/i]]
function table(rows: string[][]): EdiBox[] | null {
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const at: Partial<Record<keyof EdiBox, number>> = {}
    rows[i].forEach((c, k) => { for (const [n, re] of HEAD) if (at[n] === undefined && re.test((c ?? '').trim())) { at[n] = k; return } })
    if (at.container_no === undefined) continue
    const g = (r: string[], k: keyof EdiBox) => (at[k] === undefined ? '' : (r[at[k]!] ?? '').trim())
    const out = rows.slice(i + 1).filter((r) => validContainer(g(r, 'container_no'))).map((r): EdiBox => { const z = isoSize(g(r, 'size') || g(r, 'ctype')); const t = isoSize(`20${g(r, 'ctype').toUpperCase()}`)
      const head = (rows[i][at.weight ?? -1] ?? ''); const w = num(g(r, 'weight'))
      return { container_no: g(r, 'container_no'), size: z.size ?? (g(r, 'size').match(/^(20|40|45)/)?.[1] ?? null), ctype: z.ctype ?? t.ctype, seal_no: g(r, 'seal_no') || null, weight: w && /\b(mt|ton|tonnes?)\b/i.test(head) ? Math.round(w * 1000) : w, packages: num(g(r, 'packages')) } })
    if (out.length) return out
  }
  return null
}

/** ICEGATE import manifest: fields split by the FS character; the container part sits between <contain> and <END-contain>. */
function igm(text: string): EdiRead {
  const part = (n: string) => text.match(new RegExp(`<${n}>([\\s\\S]*?)<END-${n}>`, 'i'))?.[1] ?? ''
  const rows = part('contain').split(/\r?\n/).map((l) => l.split('\u001d').map((x) => x.trim())).filter((r) => r.length > 5)
  const boxes = rows.map((r): EdiBox | null => {
    const k = r.findIndex((c) => validContainer(c)); if (k < 0) return null
    const iso = r.slice(k + 1).map((c) => isoSize(c)).find((z) => z.size) ?? { size: null, ctype: null }
    // after the number: seal, agent code, status, packages, weight in tonnes, ISO code
    return { container_no: r[k], ...iso, seal_no: r[k + 1] || null, packages: num(r[k + 4]), weight: (() => { const w = num(r[k + 5]); return w && w < 60 ? Math.round(w * 1000) : w })() }
  }).filter((x): x is EdiBox => !!x)
  return { kind: 'Customs IGM', ...collect(boxes), ...none }
}

export function readEdiText(text: string): EdiRead {
  if (/<contain>/i.test(text)) return igm(text)
  if (/(^|')\s*EQD\+CN/m.test(text) || /^\s*(UNA|UNB)/.test(text)) return edifact(text)
  const lines = text.split(/\r?\n/).filter((l) => l.trim())
  for (const sep of ['\u001d', '|', '\t', '~', ';', ',']) { const rows = lines.map((l) => l.split(sep).map((c) => c.replace(/^"|"$/g, ''))); if (rows.some((r) => r.length > 1)) { const t = table(rows); if (t) return { kind: 'Table', ...collect(t), ...none } } }
  // nothing to go by but the numbers themselves: a size or weight on the same line is not guessed
  const nos = [...text.toUpperCase().matchAll(/(?<![A-Z])[A-Z]{3}[UJZ][ -]?\d{6}[ -]?\d(?!\d)/g)].map((m) => m[0])
  return { kind: 'Text', ...collect(nos.map((n) => ({ container_no: n, size: null, ctype: null, seal_no: null, weight: null, packages: null }))), ...none }
}
export function readEdiTable(rows: string[][]): EdiRead {
  const t = table(rows)
  return t ? { kind: 'Table', ...collect(t), ...none } : readEdiText(rows.map((r) => r.join(' ')).join('\n'))
}
