import type { EditorLine } from '../../lib/invoiceCalc'
import type { InvoiceItem } from './ItemSearch'

let keySeq = 0
export const newKey = () => `l${++keySeq}`

export function lineFromItem(i: InvoiceItem, invCur: string, source: EditorLine['source'] = 'typed'): EditorLine {
  return {
    key: newKey(), itemId: i.id, name: i.name, sac: i.sac_hsn, narration: '', qty: 1, uom: i.default_uom || 'NOS',
    currency: i.default_currency || invCur, exRate: (i.default_currency || invCur) === invCur ? 1 : 0, rate: Number(i.default_rate) || 0, discount: 0, gstRate: Number(i.gst_rate), source, validTo: null,
  }
}
