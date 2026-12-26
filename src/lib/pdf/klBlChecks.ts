import type { BlSnapshot } from './blSnapshot'
import type { BlBox } from './klBlEdits'
import { sizeAndType } from './klBlCargo.ts'
import { containerNoProblem } from '../containerNo.ts'

/*
 * What the BL maker works out by itself from one BL: do the weights and packages agree with the containers, is every container
 * complete, and what a list pasted from Excel means. Pure, so tests run it with plain node.
 */

/** A number typed with or without commas; null when it is empty or not a number. */
export function numOf(v: string | null | undefined): number | null {
  const s = String(v ?? '').replace(/,/g, '').replace(/\s*(KGS?|KG\.?|PKGS?|MT)\.?\s*$/i, '').trim()
  if (!s) return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}
/** 75,340.000: how a total weight prints. */
export const weightText = (n: number): string => n.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 })
export const countText = (n: number): string => n.toLocaleString('en-US', { maximumFractionDigits: 3 })

export interface BoxTotals { count: number; gross: number | null; pkgs: number | null }
/** Sums; null when no container has that figure, so there is nothing to compare with. */
export function boxTotals(boxes: BlBox[]): BoxTotals {
  const rows = boxes.filter((b) => b.no.trim() || b.seal.trim())
  const sum = (k: 'gross' | 'pkgs') => {
    const v = rows.map((b) => numOf(b[k])).filter((n): n is number => n !== null)
    return v.length ? Math.round(v.reduce((a, n) => a + n, 0) * 1000) / 1000 : null
  }
  return { count: rows.length, gross: sum('gross'), pkgs: sum('pkgs') }
}

const PACK = 'PACKAGES?|PKGS?|CARTONS?|CTNS?|BAGS?|BALES?|BUNDLES?|DRUMS?|PALLETS?|PIECES|PCS|ROLLS?|CASES?|BOXES|CRATES?|SACKS?|BARRELS?|COILS?|BLOCKS|JUMBO BAGS?'
const PACK_LINE = new RegExp(`(^|\\n)([^\\S\\n]*)([\\d,]+)([^\\S\\n]+(?:${PACK})\\b)`, 'i')
/** "1,260 PACKAGES" at the start of a line of the goods column, or null when no count is typed there. */
export function packagesInText(description: string): number | null {
  const m = PACK_LINE.exec(description)
  return m ? numOf(m[3]) : null
}
/** How they are packed, as that line says it: "PACKAGES". */
export const packKind = (description: string): string | null => PACK_LINE.exec(description)?.[4].trim().toUpperCase() ?? null
export function withPackages(description: string, n: number, kind?: string | null): string {
  return description.replace(PACK_LINE, (_, a: string, b: string, _c: string, d: string) => a + b + countText(n) + (kind ? ` ${kind}` : d))
}

/** What does not agree on this BL. `use` is the figure one press puts right. */
export interface Disagreement { what: 'gross' | 'net' | 'packages'; text: string; use?: number }
export function weightProblems(gross: string, net: string, description: string, boxes: BlBox[]): Disagreement[] {
  const t = boxTotals(boxes), g = numOf(gross), n = numOf(net), out: Disagreement[] = []
  if (g === null || g <= 0) out.push({ what: 'gross', text: gross.trim() && g === null ? 'This is not a weight' : 'Type the gross weight', ...(t.gross ? { use: t.gross } : {}) })
  else if (t.gross !== null && Math.abs(t.gross - g) > 0.5) out.push({ what: 'gross', text: `Containers add up to ${weightText(t.gross)}`, use: t.gross })
  if (net.trim() && n === null) out.push({ what: 'net', text: 'This is not a weight' })
  else if (n !== null && g !== null && g > 0 && n > g) out.push({ what: 'net', text: `More than the gross weight (${gross.trim()})` })
  const p = packagesInText(description)
  if (p !== null && t.pkgs !== null && p !== t.pkgs) out.push({ what: 'packages', text: `The goods say ${countText(p)}, the containers add up to ${countText(t.pkgs)}`, use: t.pkgs })
  return out
}

/** How many containers have a number, a type and a seal, and what is wrong with the others, by row. */
export function boxProblems(boxes: BlBox[]): { complete: number; count: number; twice: string[]; rows: (string | null)[] } {
  const seen = new Map<string, number>()
  for (const b of boxes) { const no = b.no.trim().toUpperCase(); if (no) seen.set(no, (seen.get(no) ?? 0) + 1) }
  const rows = boxes.map((b) => {
    const miss = [!b.no.trim() && 'number', !b.sizeType.trim() && 'type', !b.seal.trim() && 'seal'].filter(Boolean)
    if (!b.no.trim() && !b.seal.trim() && !b.sizeType.trim() && !b.gross.trim() && !b.pkgs.trim()) return 'Empty row'
    if (miss.length) return `No ${miss.join(', no ')}`
    if ((seen.get(b.no.trim().toUpperCase()) ?? 0) > 1) return 'This container is here twice'
    return null
  })
  return { complete: rows.filter((r) => r === null).length, count: boxes.length, twice: [...seen].filter(([, n]) => n > 1).map(([k]) => k), rows }
}
/** A number that looks mistyped. Said beside it, never a stop: a shipper's own box may not follow the rule. */
export const boxNoWarning = (no: string): string | null => {
  const why = containerNoProblem(no), digit = why && /should be (\d)/.exec(why)
  return digit ? `Last digit should be ${digit[1]}, check it` : why ? 'Four letters, then seven digits' : null
}

const BOX_RE = /^[A-Z]{4}[\s-]?\d{6}[\s-]?\d$/i
const TYPE_RE = /^(20|40|45)\s*(?:FT|'|FEET)?\s*[A-Z]{0,8}$/i
const HEADS: [keyof BlBox, RegExp][] = [
  ['no', /cont|box\s*no|unit/i], ['sizeType', /type|size/i], ['seal', /seal/i], ['pkgs', /pack|pkg|pcs|qty|carton|bag/i], ['gross', /gross|weight|wt|kgs?\b/i]]

export const cleanType = (t: string): string => { const s = sizeAndType(t); return s.size ? s.size + s.type.replace(/\s+/g, '') : s.type }

/** Splits at commas, but not inside a figure such as 25,120. */
function splitCommas(line: string): string[] {
  const out: string[] = ['']
  for (const part of line.split(',')) {
    const last = out[out.length - 1]
    if (out.length > 1 && /^\s*\d{1,3}(,\d{3})*$/.test(last) && /^\d{3}(\.\d+)?\s*$/.test(part)) out[out.length - 1] = last + ',' + part
    else out.push(part)
  }
  return out.slice(1)
}

/**
 * Rows copied from Excel (or an email): one container per line. With a heading row the columns are taken by their names; without
 * one they are known by what is in them: the container number, a size like 40HC, the seal, then the weight and the packages.
 */
export function parseBoxes(text: string): BlBox[] {
  const lines = text.replace(/\r/g, '').split('\n').filter((l) => l.trim())
  if (!lines.length) return []
  const sep = lines.some((l) => l.includes('\t')) ? /\t/ : lines.some((l) => l.includes(';')) ? /;/ : lines.some((l) => /,\s*[A-Z]/i.test(l)) ? ',' : /\s+/
  let rows = lines.map((l) => (sep === ',' ? splitCommas(l) : l.split(sep)).map((c) => c.trim()))
  const head = !rows[0].some((c) => BOX_RE.test(c)) && rows[0].filter((c) => HEADS.some(([, re]) => re.test(c))).length >= 1 && rows[0].every((c) => !/^\d[\d,.]*$/.test(c))
  const col: Partial<Record<keyof BlBox, number>> = {}
  if (head) {
    rows[0].forEach((c, i) => { if (/net|tare/i.test(c)) return; const h = HEADS.find(([k, re]) => col[k] === undefined && re.test(c)); if (h) col[h[0]] = i })
    rows = rows.slice(1)
  }
  if (col.no === undefined) {
    const width = Math.max(0, ...rows.map((r) => r.length))
    const share = (i: number, f: (c: string) => boolean) => rows.filter((r) => r[i] && f(r[i])).length
    const cols = Array.from({ length: width }, (_, i) => i)
    const best = (f: (c: string) => boolean, not: (number | undefined)[]) => cols.filter((i) => !not.includes(i)).map((i) => [i, share(i, f)] as const).filter(([, n]) => n * 2 >= rows.length && n > 0).sort((a, b) => b[1] - a[1])[0]?.[0]
    col.no = best((c) => BOX_RE.test(c), []) ?? 0
    col.sizeType ??= best((c) => TYPE_RE.test(c) && !/^\d+$/.test(c), [col.no])
    const serial = (i: number) => i < col.no! && rows.every((r, n) => !r[i] || numOf(r[i]) === n + 1)
    const rest = cols.filter((i) => i !== col.no && i !== col.sizeType && !serial(i))
    const nums = rest.filter((i) => share(i, (c) => numOf(c) !== null) * 2 >= rows.length)
    // a seal of digits only looks like a weight: with three number columns the first is the seal
    const seal = rest.find((i) => !nums.includes(i) && rows.some((r) => r[i])) ?? (nums.length >= 3 ? nums[0] : undefined)
    const figures = nums.filter((i) => i !== seal)
    const big = (i: number) => Math.max(...rows.map((r) => numOf(r[i]) ?? 0))
    let [a, b] = figures
    if (a !== undefined && b !== undefined && big(b) > big(a) && rows.every((r) => Number.isInteger(numOf(r[a]) ?? 0))) [a, b] = [b, a]
    col.seal ??= seal; col.gross ??= a; col.pkgs ??= b
  }
  const at = (r: string[], k: keyof BlBox) => (col[k] === undefined ? '' : (r[col[k]!] ?? ''))
  return rows.map((r) => {
    const g = numOf(at(r, 'gross')), p = numOf(at(r, 'pkgs'))
    return { no: at(r, 'no').replace(/[\s-]/g, '').toUpperCase(), sizeType: cleanType(at(r, 'sizeType')), seal: at(r, 'seal').toUpperCase(), gross: g ? g.toFixed(3) : '', pkgs: p ? String(p) : '' }
  }).filter((b) => b.no && !/^TOTAL/.test(b.no))
}

/** The pasted list laid over what is there: a number already listed is filled in, a new one is added, empty rows go. */
export function mergeBoxes(now: BlBox[], add: BlBox[]): BlBox[] {
  const out = now.filter((b) => b.no.trim() || b.seal.trim()).map((b) => ({ ...b }))
  for (const a of add) {
    const old = out.find((b) => b.no.trim().toUpperCase() === a.no)
    if (old) for (const k of ['sizeType', 'seal', 'gross', 'pkgs'] as const) { if (a[k]) old[k] = a[k] }
    else out.push({ ...a })
  }
  return out
}

/** The labels of what is still empty on the BL's face, by step of the screen. */
export function emptyBoxes(s: BlSnapshot): { parties: string[]; route: string[]; cargo: string[] } {
  const e = (v: string | undefined, l: string) => ((v ?? '').trim() ? [] : [l])
  return {
    parties: [...e(s.consignor, 'Shipper'), ...e(s.consignee, 'Consignee'), ...e(s.notifyAddress, 'Notify party')],
    route: [...e(s.oceanVessel, 'Vessel'), ...e(s.voyageNo, 'Voyage'), ...e(s.portOfLoading, 'Port of loading'), ...e(s.portOfDischarge, 'Port of discharge')],
    cargo: s.kl && !(s.kl.middle ?? []).some((l) => l.trim()) && !s.kl.goods.length ? ['Description of goods'] : [],
  }
}
