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
import { containersAnywhere, iso6346Ok, weightNum, type BlRead } from './blParse.ts'
import { boxExtras } from './blExtras.ts'

/** The Container info code for a type printed on a BL (40'HC -> 40HC), or null when it is not one of the usual codes. */
export function ctypeCode(v: string | null | undefined): string | null {
  const k = ctypeKey(v)
  return ['20GP', '40GP', '40HC', '20RF', '40RF', '40RH', '20OT', '40OT', '20FR', '40FR', '20TK'].includes(k) ? k : null
}

export interface BothBox {
  no: string; seal: string | null; type: string | null; packages: string | null; gross_kg: string | null; net_kg: string | null
  /** 30 Dec: the tare weight, where a BL prints it for the container */
  tare_kg?: string | null
  /** details not filled because the two documents print them differently */
  left: { field: string; first: string | null; second: string | null }[]
}
export interface OnBoth { both: BothBox[]; onlyFirst: string[]; onlySecond: string[] }

/** Container numbers printed anywhere on both documents, with the details both agree on. */
export function containersOnBoth(first: BlRead, second: BlRead): OnBoth {
  const a = containersAnywhere(first); const b = containersAnywhere(second)
  const xa = boxExtras(first), xb = boxExtras(second)
  // a tare weight one of them prints, or both print the same (scales differ by a few kilos); two different ones are left empty
  const tare = (no: string) => { const x = xa.get(no)?.tare_kg, y = xb.get(no)?.tare_kg; return x && y && Math.abs(Number(x) - Number(y)) > 50 ? {} : x || y ? { tare_kg: x ?? y } : {} }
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
      gross_kg: bad.has('gross kg') ? null : m.gross_kg ?? null, net_kg: bad.has('net kg') ? null : m.net_kg ?? null, ...tare(no),
      left: g.diffs.map((d) => ({ field: d.field, first: d.hbl, second: d.mbl })),
    }
  })
  return { both, onlyFirst: a.filter((n) => !b.includes(n)), onlySecond: b.filter((n) => !a.includes(n)) }
}

export interface BoxRow { id: string; container_no: string | null; size_type: string | null; seal_no: string | null; packages: string | null; net_weight_kg: number | null; gross_weight_kg: number | null; tare_kg?: number | null }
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
      if (mine.tare_kg === null && kg(c.tare_kg) != null) patch.tare_kg = kg(c.tare_kg)!
      if (!mine.size_type && ctypeCode(c.type)) patch.size_type = ctypeCode(c.type)!
      if (Object.keys(patch).length) ops.push({ kind: 'update', id: mine.id, no: c.no, patch })
      continue
    }
    const fill: Record<string, string | number> = { container_no: c.no }
    if (c.seal) fill.seal_no = c.seal
    if (c.packages) fill.packages = c.packages
    if (kg(c.gross_kg) != null) fill.gross_weight_kg = kg(c.gross_kg)!
    if (kg(c.net_kg) != null) fill.net_weight_kg = kg(c.net_kg)!
    if (kg(c.tare_kg) != null) fill.tare_kg = kg(c.tare_kg)!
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

/**
 * 19 Dec (Ameya: "even if any one hbl or mbl is there for now, just add the containers"): the documents a booking's containers can come
 * from when it does not have both a read HBL and a read MBL (that pair is checked by containersOnBoth above). The final HBL and MBL come
 * first, then the drafts uploaded as HBL draft and MBL draft. A scan with no text counts as missing.
 */
export type DocSlot = 'HBL' | 'MBL' | 'HBL_DRAFT' | 'MBL_DRAFT'
export const DOC_NAME: Record<DocSlot, string> = { HBL: 'HBL', MBL: 'MBL', HBL_DRAFT: 'HBL draft', MBL_DRAFT: 'MBL draft' }

const wStr = (v: string | null | undefined) => { const n = weightNum(v); return n != null && n > 0 ? String(n) : null }

/** Every valid container number on one document, with the seal, type, packages and weights its container table prints for it. */
export function containersOnOne(read: BlRead): BothBox[] {
  const extra = boxExtras(read)
  return containersAnywhere(read).map((no) => {
    const t = extra.get(no)?.tare_kg
    const c = (read.containers ?? []).find((x) => noOf(x.no).replace(/[^A-Z0-9]/g, '') === no)
    return { no, seal: c?.seal ?? null, type: c?.type ?? null, packages: c?.packages ?? null, gross_kg: wStr(c?.gross_kg), net_kg: wStr(c?.net_kg), ...(t ? { tare_kg: t } : {}), left: [] }
  })
}

export interface OneDocPlan {
  /** the documents used: one, or an HBL and an MBL (final or draft) */
  from: DocSlot[]
  /** the containers to put in Container info (empty when the count is held) */
  boxes: BothBox[]
  /** with two documents: numbers printed on one of them only (never added) */
  flags: { no: string; on: string; missing: string }[]
  /** the valid container numbers each document prints: anywhere on it, and in its container table */
  counts: { slot: DocSlot; all: number; table: number }[]
  /** which numbers were taken: every number on the document(s), or only those listed with a seal, type or weight (a stray number left out) */
  source: 'all numbers' | 'container table'
  /** set when the count differs from the booking's number of containers: nothing is added and this says why */
  held: string | null
  /** a document that showed no container number and was left out */
  note: string | null
}

/**
 * The valid container numbers a document lists as containers: printed with a seal, type, package count or weight beside them, each once.
 * A number with none of these (one in the remarks, the clauses or "previous unit") is left out.
 */
export function tableNos(read: BlRead): string[] {
  return [...new Set((read.containers ?? []).filter((c) => c.seal || c.type || c.packages || c.gross_kg || c.net_kg)
    .map((c) => noOf(c.no).replace(/[^A-Z0-9]/g, '')).filter((n) => iso6346Ok(n)))]
}

const plural = (n: number) => `${n} container${n === 1 ? '' : 's'}`

/**
 * The containers for a booking that has no read HBL and MBL pair. With an HBL (final, else draft) and an MBL (final, else draft), the rule
 * for two BLs holds: only containers printed on both are added, and one printed on just one of them is flagged. With one document only,
 * its container numbers are added. null when the booking has both a read HBL and a read MBL (the pair check owns it) or no readable
 * document at all.
 * 19 Dec (Ameya: "make sure the document has the same no. of containers that the booking does and takes only those containers, doesnt
 * repeat a same container"): with the booking's number of containers (want), the numbers are taken only when their count is exactly that.
 * Every valid number on the page is tried first; when that count is off (a stray number in remarks or the clauses), the numbers listed
 * with a seal, type or weight are tried; when neither matches, nothing is added and held says what was found. Each number is taken once.
 */
export function oneDocPlan(reads: Partial<Record<DocSlot, BlRead | null | undefined>>, want: number | null = null): OneDocPlan | null {
  const ok = (s: DocSlot) => { const r = reads[s]; return r && !r._scanned ? r : null }
  if (ok('HBL') && ok('MBL')) return null
  // a document on which no container number could be read (a list on an attached sheet, a picture) neither confirms nor contradicts:
  // the other document is used alone, and the note says so
  const some = (s: DocSlot) => !!ok(s) && containersAnywhere(ok(s)!).length > 0
  const blankDocs = (['HBL', 'MBL', 'HBL_DRAFT', 'MBL_DRAFT'] as DocSlot[]).filter((s) => ok(s) && !some(s))
  const hs: DocSlot | null = some('HBL') ? 'HBL' : some('HBL_DRAFT') ? 'HBL_DRAFT' : null
  const ms: DocSlot | null = some('MBL') ? 'MBL' : some('MBL_DRAFT') ? 'MBL_DRAFT' : null
  const note = blankDocs.length && (hs || ms) ? `no container number could be read on the ${blankDocs.map((s) => DOC_NAME[s]).join(' or ')}, so the ${DOC_NAME[(hs ?? ms)!]}${hs && ms ? ` and ${DOC_NAME[ms]}` : ''} ${hs && ms ? 'were' : 'was'} used` : null
  const countOf = (s: DocSlot) => ({ slot: s, all: containersAnywhere(ok(s)!).length, table: tableNos(ok(s)!).length })
  if (hs && ms) {
    const h = ok(hs)!; const m = ok(ms)!
    const on = containersOnBoth(h, m)
    const flags = [...on.onlyFirst.map((no) => ({ no, on: DOC_NAME[hs], missing: DOC_NAME[ms] })), ...on.onlySecond.map((no) => ({ no, on: DOC_NAME[ms], missing: DOC_NAME[hs] }))]
    const counts = [countOf(hs), countOf(ms)]
    const shared = on.both.map((b) => b.no)
    const tb = tableNos(h).filter((n) => tableNos(m).includes(n))
    if (want == null || shared.length === want) return { from: [hs, ms], boxes: on.both, flags, counts, source: 'all numbers', held: null, note }
    if (tb.length === want) return { from: [hs, ms], boxes: on.both.filter((b) => tb.includes(b.no)), flags, counts, source: 'container table', held: null, note }
    return { from: [hs, ms], boxes: [], flags, counts, source: 'all numbers', note, held: `the ${DOC_NAME[hs]} and ${DOC_NAME[ms]} have ${plural(shared.length)} in common, the booking says ${want}` }
  }
  const one = hs ?? ms
  if (!one) return blankDocs.length ? { from: [blankDocs[0]], boxes: [], flags: [], counts: blankDocs.map((s) => ({ slot: s, all: 0, table: 0 })), source: 'all numbers', held: null, note: null } : null
  const r = ok(one)!
  const all = containersOnOne(r)
  const tab = tableNos(r)
  const counts = [countOf(one)]
  if (want == null || all.length === want) return { from: [one], boxes: all, flags: [], counts, source: 'all numbers', held: null, note }
  if (tab.length === want) return { from: [one], boxes: all.filter((b) => tab.includes(b.no)), flags: [], counts, source: 'container table', held: null, note }
  const seen = all.length === tab.length ? plural(all.length) : `${plural(all.length)} (${tab.length} listed with a seal, type or weight)`
  return { from: [one], boxes: [], flags: [], counts, source: 'all numbers', note, held: `the ${DOC_NAME[one]} has ${seen}, the booking says ${want}` }
}
