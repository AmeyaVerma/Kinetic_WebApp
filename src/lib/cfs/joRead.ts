import type { EdiBl, EdiBox, EdiRead } from './edi'
import type { BlRead } from '../blParse'

/** What was read from a BL or an EDI file, ready to be checked by a person before it goes on the job order. */
export interface JoRead { from: 'BL' | 'EDI'; how: string; bl: string | null; bl_date: string | null; vessel: string | null; voyage: string | null; igm_no: string | null; igm_date: string | null; shipper: string | null; consignee: string | null; pol: string | null; cargo: string | null; packages: number | null; weight: number | null; boxes: EdiBox[]; repeated: string[]; unread?: string[]; imo?: string | null; item_no?: string | null; cfs_code?: string | null; bls?: EdiBl[] }

/** first number of "1,234 CTNS" or "26,100.00 KGS" */
const num = (v: string | null | undefined) => { const m = (v ?? '').replace(/,(?=\d{3}\b)/g, '').match(/\d+(\.\d+)?/); return m && Number(m[0]) > 0 ? Number(m[0]) : null }
const t = (v: string | null | undefined) => (v ?? '').trim() || null

/** One BL out of a Customs file that lists many: only its own boxes and details go on the job order. */
export const pickBl = (r: JoRead, b: EdiBl): JoRead => ({ ...r, bl: b.bl || null, bl_date: b.bl_date, item_no: b.item_no, cfs_code: b.cfs_code, shipper: b.shipper, consignee: b.consignee, pol: b.pol, cargo: b.cargo, packages: b.packages, weight: b.weight, boxes: b.boxes, repeated: [], unread: b.unread, bls: undefined })
export const fromEdi = (r: EdiRead): JoRead => { const x = ediFacts(r); return r.bls?.length === 1 && r.bls[0].boxes.length === r.boxes.length ? pickBl(x, r.bls[0]) : { ...x, bls: r.bls } }
const ediFacts = (r: EdiRead): JoRead => ({ imo: r.imo ?? null, from: 'EDI', how: r.kind, bl: r.bl, bl_date: null, vessel: r.vessel, voyage: r.voyage, igm_no: r.igm_no, igm_date: r.igm_date, shipper: null, consignee: null, pol: null, cargo: null, packages: null, weight: null, boxes: r.boxes, repeated: r.repeated, unread: r.unread })

export function fromBl(r: BlRead, size: (type: string | null | undefined) => { size: string | null; ctype: string | null }, day: (s: string | null | undefined) => string | null): JoRead {
  // "SAMPLE STAR / 014W" in one box of the BL: the part after the slash is the voyage
  const both = (r.vessel ?? '').match(/^(.*?[A-Za-z]{2}.*?)\s*\/\s*((?=\S*\d)[A-Z0-9-]{2,8})$/i); const vy = (r.voyage ?? '').split('/').pop()
  return { from: 'BL', how: r._method === 'ocr' ? 'scan' : 'PDF', bl: t(r.bl_no), bl_date: day(r.bl_date), vessel: t(both?.[1] ?? r.vessel), voyage: t(both ? both[2] : vy), igm_no: null, igm_date: null, shipper: t(r.shipper), consignee: t(r.consignee), pol: t(r.pol), cargo: t(r.commodity), packages: num(r.packages), weight: num(r.gross_weight_kg),
    boxes: r.containers.map((c) => ({ container_no: c.no, ...size(c.type), seal_no: t(c.seal), weight: num(c.gross_kg), packages: num(c.packages) })), repeated: [] }
}

/** the size word of the Fedrex list for a box (20GP, 40HC …); nothing when the file did not say it for certain */
export function sizeWord(b: Pick<EdiBox, 'size' | 'ctype'>, list: string[]): string {
  if (!b.size) return ''
  const has = (x: string) => list.find((o) => o.toUpperCase().replace(/[^A-Z0-9]/g, '') === x)
  return has(`${b.size}${b.ctype ?? 'GP'}`) ?? (b.ctype ? '' : has(b.size) ?? '')
}
const key = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/^M\.?V\.?\s+/, '').replace(/[^A-Z0-9]/g, '')
/** the same vessel and voyage in the master, whatever the spacing (EVER LADEN / 077 W) */
export const sameVoyage = (vessel: string | null, voyage: string | null, v: { vessel: string; voyage: string }) => !!key(vessel) && !!key(voyage) && key(vessel) === key(v.vessel) && key(voyage).replace(/^0+/, '') === key(v.voyage).replace(/^0+/, '')
const co = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/\b(m\/s|pvt|private|ltd|limited|llp|co|company|the)\b\.?/g, '').replace(/[^a-z0-9]/g, '')
/** the same company in a master, ignoring Pvt, Ltd and the like */
export const sameName = <T extends { name: string }>(name: string | null, list: T[]): T | undefined => { const k = co(name); return k.length > 3 ? list.find((x) => co(x.name) === k) : undefined }

// ── 27 Dec 2026 (Siddharth): the boxes of a BL or EDI go on the job order at once; a person is asked only when the file may be the wrong one ──
export interface OnJob { mine: string; hbl: string; mbl: string; boxes: string[]; cfs: { code: string; edi_code?: string | null }[] }
/** our CFS behind a customs code */
export const codeOf = (cfs: OnJob['cfs'], c: string | null | undefined) => (c ? cfs.find((p) => (p.edi_code ?? '').trim().toUpperCase() === c.trim().toUpperCase())?.code ?? null : null)
/** a BL is the HBL and a Customs file gives the MBL, unless the job order already has that number in the other place */
export const blSlot = (r: Pick<JoRead, 'bl' | 'from'>, j: Pick<OnJob, 'hbl' | 'mbl'>): 'hbl' | 'mbl' => (key(r.bl) && key(r.bl) === key(j.mbl) ? 'mbl' : key(r.bl) && key(r.bl) === key(j.hbl) ? 'hbl' : r.from === 'BL' ? 'hbl' : 'mbl')
/** why a person must look first; null = put it on the job order at once */
export function doubt(r: JoRead, j: OnJob): string | null {
  const ours = codeOf(j.cfs, r.cfs_code); const chosen = j.cfs.find((p) => p.code === j.mine)
  if (r.cfs_code && j.mine && (chosen?.edi_code ? ours !== j.mine : !!ours && ours !== j.mine)) return `This BL goes to ${ours ?? r.cfs_code} in the file, but the job order is for ${j.mine}.`
  const slot = blSlot(r, j); const has = slot === 'hbl' ? j.hbl : j.mbl
  if (key(r.bl) && key(has) && key(r.bl) !== key(has)) return `The file is for BL ${r.bl}, but the job order has ${slot.toUpperCase()} ${has.trim()}.`
  if (r.boxes.length && j.boxes.length && !r.boxes.some((b) => j.boxes.includes(b.container_no))) return 'None of the containers in the file is on this job order yet, which already has others.'
  if (r.from === 'EDI' && !r.bl && r.boxes.length > 30) return `The file has ${r.boxes.length} containers and no BL number: it may be a whole vessel.`
  return null
}
/** the one BL of a many-BL file that belongs to this job order: by its number, or the only one for its CFS. null = a person picks */
export function ownBl(bls: EdiBl[], j: OnJob): EdiBl | null {
  const nos = [key(j.hbl), key(j.mbl)].filter(Boolean); const only = (l: EdiBl[]) => (l.length === 1 ? l[0] : null)
  if (nos.length) return only(bls.filter((b) => nos.includes(key(b.bl))))
  return j.mine ? only(bls.filter((b) => codeOf(j.cfs, b.cfs_code) === j.mine)) : null
}
export interface BoxRow { container_no: string; size: string; seal_no: string; weight: string; packages: string }
/** boxes already listed keep what stands there and get only their blanks filled; the rest is new. `differ` = the paper says something else */
export function mergeBoxes<T extends BoxRow>(rows: T[], boxes: EdiBox[], sizes: string[], blank: () => T): { rows: T[]; added: number; filled: number; differ: string[] } {
  const no = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, ''); const got = new Map(boxes.map((b) => [b.container_no, b])); const differ: string[] = []; let filled = 0
  const of = (b: EdiBox): BoxRow => ({ container_no: b.container_no, size: sizeWord(b, sizes), seal_no: b.seal_no ?? '', weight: b.weight ? String(b.weight) : '', packages: b.packages ? String(b.packages) : '' })
  const kept = rows.map((r) => {
    const b = got.get(no(r.container_no)); if (!b) return r
    got.delete(b.container_no); const n = of(b); const x = { ...r }; let any = false
    for (const [k, word] of [['size', 'size'], ['seal_no', 'seal'], ['weight', 'weight'], ['packages', 'packages']] as const) {
      if (!n[k]) continue
      if (!x[k]) { x[k] = n[k]; any = true } else if (k === 'weight' || k === 'packages' ? Math.abs(Number(x[k]) - Number(n[k])) > 1 : no(x[k]) !== no(n[k])) differ.push(`${b.container_no} ${word} ${x[k]}, the file says ${n[k]}`)
    }
    if (any) filled++
    return x
  })
  const add = [...got.values()].map((b) => ({ ...blank(), ...of(b) }))
  return { rows: [...kept, ...add], added: add.length, filled, differ }
}
