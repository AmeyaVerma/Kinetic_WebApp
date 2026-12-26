import type { BlSnapshot } from './pdf/blSnapshot'
import { blEditDefaults, type BlBox, type BlTextKey } from './pdf/klBlEdits.ts'
import type { Change } from './invoiceChanges'

/**
 * What a BL says, box by box, as plain text: kept each time it is sent for approval (SQL 3740), so that the next time an Admin reads only what changed.
 * Also the names of the boxes, in one place, for the changes and for the customer's SI beside the BL. Pure, so tests run it with plain node.
 */
export const BOX_NAME: Record<BlTextKey, string> = {
  consignor: 'Shipper', consignee: 'Consignee', notifyAddress: 'Notify party', vesselVoyage: 'Vessel and voyage', portOfLoading: 'Port of loading', portOfDischarge: 'Port of discharge',
  portOfReceipt: 'Port of receipt', finalPort: 'Final port of delivery', preCarriage: 'Pre-carriage', transhipment: 'Place of transhipment', deliveryAgent: 'Delivery agent',
  shippedOnBoard: 'Shipped on board', description: 'Description of goods', grossWeight: 'Gross weight', netWeight: 'Net weight', measurement: 'Measurement',
}
export type Shown = Record<string, string>

const boxLine = (b: BlBox) => [b.sizeType, b.seal && `seal ${b.seal}`, b.gross && `${b.gross} kg`, b.pkgs && `${b.pkgs} packages`].filter(Boolean).join(', ')
export function shownTexts(s: BlSnapshot, blType: string, freightTerms: string | null | undefined): Shown {
  const d = blEditDefaults(s), out: Shown = { blType, freightTerms: (freightTerms ?? '').toUpperCase() }
  for (const k of Object.keys(BOX_NAME) as BlTextKey[]) out[k] = d[k]
  out.shippedOnBoard = d.shippedOnBoard.split('-').reverse().join('/')
  d.boxes.forEach((b, i) => { out[`box:${b.no.trim().toUpperCase() || `row ${i + 1}`}`] = boxLine(b) })
  return out
}
const NAME: Record<string, string> = { ...BOX_NAME, blType: 'BL type', freightTerms: 'Freight terms' }
const nameOf = (k: string) => NAME[k] ?? `Container ${k.replace(/^box:/, '')}`
const tidy = (v: string | undefined) => (v ?? '').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').trim()

/** Old and new, only where the text is another one. */
export function shownChanges(was: Shown | null | undefined, now: Shown | null | undefined): Change[] {
  if (!was || !now) return []
  const keys = [...Object.keys(now), ...Object.keys(was).filter((k) => !(k in now))]
  return keys.filter((k) => tidy(was[k]) !== tidy(now[k])).map((k) => {
    const box = k.startsWith('box:'), one = (m: Shown) => (box ? (k in m ? tidy(m[k]) || 'on the BL' : null) : tidy(m[k]) || null)
    return { what: nameOf(k), was: one(was), now: one(now) }
  })
}
