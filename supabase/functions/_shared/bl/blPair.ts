// GENERATED from src/lib/blPair.ts by scripts/bl-shared.mjs. Do not edit here.
/**
 * 19 Dec (Ameya): "add containers found anywhere on both BLs". Pure (no side-effect imports), so it runs in tests and in the server's
 * automatic check (supabase/functions/bl-auto-check), which fills Container info the same way the browser does.
 *
 * A container goes into Container info when its number (a valid ISO 6346 number) is printed anywhere on BOTH documents: the HBL and the
 * MBL, or the HBL and the SI when the booking has an SI and no MBL. It is added even when something else on the booking disagrees, because
 * the number itself is confirmed by two documents. Its seal, type, packages and weights are filled only where both documents print them the
 * same (or one prints a value the other leaves blank, in the container table of both); a detail the two print differently is left empty and
 * reported. A number on one document only is never added. Nothing already in Container info is overwritten.
 */
import { containerAgreement, ctypeKey } from './blCompare.ts'
import { containersAnywhere, type BlRead } from './blParse.ts'

/** The Container info code for a type printed on a BL (40'HC -> 40HC), or null when it is not one of the usual codes. */
export function ctypeCode(v: string | null | undefined): string | null {
  const k = ctypeKey(v)
  return ['20GP', '40GP', '40HC', '20RF', '40RF', '40RH', '20OT', '40OT', '20FR', '40FR', '20TK'].includes(k) ? k : null
}

export interface BothBox {
  no: string; seal: string | null; type: string | null; packages: string | null; gross_kg: string | null; net_kg: string | null
  /** details not filled because the two documents print them differently */
  left: { field: string; first: string | null; second: string | null }[]
}
export interface OnBoth { both: BothBox[]; onlyFirst: string[]; onlySecond: string[] }

/** Container numbers printed anywhere on both documents, with the details both agree on. */
export function containersOnBoth(first: BlRead, second: BlRead): OnBoth {
  const a = containersAnywhere(first); const b = containersAnywhere(second)
  const ag = new Map(containerAgreement(first, second).map((x) => [x.no, x]))
  const both: BothBox[] = a.filter((n) => b.includes(n)).map((no) => {
    const g = ag.get(no)
    // details only when the container is in the container table of both documents (agreement checked); a number found only in the
    // other document's text adds the number alone
    if (!g || !g.both) return { no, seal: null, type: null, packages: null, gross_kg: null, net_kg: null, left: [] }
    const bad = new Set(g.diffs.map((d) => d.field))
    const m = g.merged
    return {
      no, seal: bad.has('seal') ? null : m.seal ?? null, type: bad.has('type') ? null : m.type ?? null, packages: bad.has('packages') ? null : m.packages ?? null,
      gross_kg: bad.has('gross kg') ? null : m.gross_kg ?? null, net_kg: bad.has('net kg') ? null : m.net_kg ?? null,
      left: g.diffs.map((d) => ({ field: d.field, first: d.hbl, second: d.mbl })),
    }
  })
  return { both, onlyFirst: a.filter((n) => !b.includes(n)), onlySecond: b.filter((n) => !a.includes(n)) }
}

export interface BoxRow { id: string; container_no: string | null; size_type: string | null; seal_no: string | null; packages: string | null; net_weight_kg: number | null; gross_weight_kg: number | null }
export type BoxOp =
  | { kind: 'update'; id: string; no: string; patch: Record<string, string | number> }
  | { kind: 'insert'; no: string; fill: Record<string, string | number> }

const kg = (v: string | null | undefined) => { const n = Number(String(v ?? '').replace(/,/g, '')); return Number.isFinite(n) && n > 0 ? n : null }
const noOf = (v: string | null | undefined) => String(v ?? '').replace(/\s+/g, '').toUpperCase()
// a blank row: no number, or a stand-in number (TBAZ9 and six digits, containerSlots.ts)
const blankNo = (v: string | null | undefined) => !noOf(v) || /^TBAZ9\d{6}$/.test(noOf(v))
const sameType = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && ctypeKey(a) === ctypeKey(b)

/**
 * What to write to Container info for the containers on both documents: a container already listed gets only its empty seal, type,
 * packages and weights; a new one takes a blank row (of the same type when there is one) or is added. Nothing typed is overwritten.
 */
export function containerFillOps(rows: BoxRow[], both: BothBox[]): BoxOp[] {
  const ops: BoxOp[] = []
  const blanks = rows.filter((r) => blankNo(r.container_no))
  for (const c of both) {
    const mine = rows.find((r) => noOf(r.container_no) === c.no)
    if (mine) {
      const patch: Record<string, string | number> = {}
      if (!mine.seal_no && c.seal) patch.seal_no = c.seal
      if (!mine.packages && c.packages) patch.packages = c.packages
      if (mine.gross_weight_kg == null && kg(c.gross_kg) != null) patch.gross_weight_kg = kg(c.gross_kg)!
      if (mine.net_weight_kg == null && kg(c.net_kg) != null) patch.net_weight_kg = kg(c.net_kg)!
      if (!mine.size_type && ctypeCode(c.type)) patch.size_type = ctypeCode(c.type)!
      if (Object.keys(patch).length) ops.push({ kind: 'update', id: mine.id, no: c.no, patch })
      continue
    }
    const fill: Record<string, string | number> = { container_no: c.no }
    if (c.seal) fill.seal_no = c.seal
    if (c.packages) fill.packages = c.packages
    if (kg(c.gross_kg) != null) fill.gross_weight_kg = kg(c.gross_kg)!
    if (kg(c.net_kg) != null) fill.net_weight_kg = kg(c.net_kg)!
    const i = blanks.findIndex((b) => sameType(b.size_type, c.type))
    const slot = blanks.length ? blanks.splice(i >= 0 ? i : 0, 1)[0] : undefined
    if (!slot?.size_type && ctypeCode(c.type)) fill.size_type = ctypeCode(c.type)!
    ops.push(slot ? { kind: 'update', id: slot.id, no: c.no, patch: fill } : { kind: 'insert', no: c.no, fill })
  }
  return ops
}

/** A container number printed on one document only (never added to Container info). */
export interface OneDocBox { no: string; on: string; missing: string }

/**
 * 19 Dec (Ameya: "if a container is just on one bl Flag it"): the valid container numbers printed on one document only, with the document
 * they are on and the one they are missing from. They are never added to Container info; the booking shows them as a flag.
 */
export function oneDocOnly(on: OnBoth, secondName: 'MBL' | 'SI'): OneDocBox[] {
  return [
    ...on.onlyFirst.map((no) => ({ no, on: 'HBL', missing: secondName })),
    ...on.onlySecond.map((no) => ({ no, on: secondName, missing: 'HBL' })),
  ]
}

/** The flag's line for one such container. */
export function oneDocText(b: OneDocBox, inContainerInfo: boolean): string {
  return `${b.no} is on the ${b.on} but not on the ${b.missing}${inContainerInfo ? ' (it is already in Container info)' : ', so it was not added to Container info'}`
}
