import type { EdiBox, EdiRead } from './edi'
import type { BlRead } from '../blParse'

/** What was read from a BL or an EDI file, ready to be checked by a person before it goes on the job order. */
export interface JoRead { from: 'BL' | 'EDI'; how: string; bl: string | null; bl_date: string | null; vessel: string | null; voyage: string | null; igm_no: string | null; igm_date: string | null; shipper: string | null; consignee: string | null; pol: string | null; cargo: string | null; packages: number | null; weight: number | null; boxes: EdiBox[]; repeated: string[] }

/** first number of "1,234 CTNS" or "26,100.00 KGS" */
const num = (v: string | null | undefined) => { const m = (v ?? '').replace(/,(?=\d{3}\b)/g, '').match(/\d+(\.\d+)?/); return m && Number(m[0]) > 0 ? Number(m[0]) : null }
const t = (v: string | null | undefined) => (v ?? '').trim() || null

export const fromEdi = (r: EdiRead): JoRead => ({ from: 'EDI', how: r.kind, bl: r.bl, bl_date: null, vessel: r.vessel, voyage: r.voyage, igm_no: r.igm_no, igm_date: r.igm_date, shipper: null, consignee: null, pol: null, cargo: null, packages: null, weight: null, boxes: r.boxes, repeated: r.repeated })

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
