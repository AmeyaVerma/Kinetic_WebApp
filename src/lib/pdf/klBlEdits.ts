import type { BlSnapshot, KlBlCargo } from './blSnapshot'
import { KL_SAID_TO_CONTAIN, KL_WRAP, klMiddleLines, wrapText } from './klBlCargo.ts'

/**
 * Edits typed on one BL (Siddharth, 21 Dec: "the bl details like consignee shipper notify party description containers,
 * etc etc should be editable so to order of etc etc can be edited by us").
 *
 * Kept on that BL's row (bls.current_fields.bl_edits), never written back to the booking. A field left out prints from
 * the booking as before. Edits are made while the BL is a draft; once issued, changes go through an amendment.
 */
export interface BlEdits {
  consignor?: string
  consignee?: string
  notifyAddress?: string
  /** The goods column as it prints: count line, SAID TO CONTAIN, goods, HS codes and clauses. */
  description?: string
  /** One row per container: number, size-type, seal, gross weight, packages. */
  boxes?: KlBlCargo['boxes']
}

export const BL_EDIT_KEYS = ['consignor', 'consignee', 'notifyAddress', 'description', 'boxes'] as const

/** The edits stored on a BL row, cleaned of anything that is not an edit. */
export function readBlEdits(currentFields: unknown): BlEdits {
  const raw = (currentFields as { bl_edits?: unknown } | null)?.bl_edits
  if (!raw || typeof raw !== 'object') return {}
  const r = raw as Record<string, unknown>
  const out: BlEdits = {}
  for (const k of ['consignor', 'consignee', 'notifyAddress', 'description'] as const) {
    if (typeof r[k] === 'string') out[k] = r[k] as string
  }
  if (Array.isArray(r.boxes)) {
    out.boxes = (r.boxes as Record<string, unknown>[]).map((b) => ({
      no: String(b?.no ?? ''),
      sizeType: String(b?.sizeType ?? ''),
      seal: String(b?.seal ?? ''),
      gross: String(b?.gross ?? ''),
      pkgs: String(b?.pkgs ?? ''),
    }))
  }
  return out
}

/** Whether anything is edited. */
export function hasBlEdits(e: BlEdits): boolean {
  return BL_EDIT_KEYS.some((k) => e[k] !== undefined)
}

/** The text each field shows before any edit: what prints from the booking. */
export function blEditDefaults(s: BlSnapshot): Required<BlEdits> {
  return {
    consignor: s.consignor,
    consignee: s.consignee,
    notifyAddress: s.notifyAddress,
    description: s.kl ? klMiddleLines(s.kl).join('\n') : s.packagesAndDescription,
    boxes: s.kl ? s.kl.boxes.map((b) => ({ ...b })) : [],
  }
}

/** The snapshot with this BL's edits laid over it. */
export function applyBlEdits(s: BlSnapshot, e: BlEdits | null | undefined): BlSnapshot {
  if (!e || !hasBlEdits(e)) return s
  const out: BlSnapshot = { ...s }
  if (e.consignor !== undefined) out.consignor = e.consignor
  if (e.consignee !== undefined) out.consignee = e.consignee
  if (e.notifyAddress !== undefined) out.notifyAddress = e.notifyAddress
  if (s.kl) {
    const kl: KlBlCargo = { ...s.kl }
    if (e.description !== undefined) {
      // Long lines wrap to the column; blank lines stay, as they space the column out.
      kl.middle = e.description
        .replace(/\r/g, '')
        .replace(/\n+$/, '')
        .split('\n')
        .flatMap((l) => (l.trim() ? wrapText(l, KL_WRAP.goods) : ['']))
    }
    if (e.boxes !== undefined) kl.boxes = e.boxes.filter((b) => b.no.trim() || b.seal.trim())
    out.kl = kl
  } else if (e.description !== undefined) {
    out.packagesAndDescription = e.description
  }
  return out
}

/** Lines of an edited goods column that print in regular weight: the fixed wording and the clauses. */
export function klPlainLines(k: KlBlCargo): Set<string> {
  return new Set([...KL_SAID_TO_CONTAIN, ...k.clauses])
}
