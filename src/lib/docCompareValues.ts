import { weightText } from './blParse.ts'

/** A25: the ten fields compared between an SI and a BL draft (or an MBL and an HBL). Values are read from the PDF's text layer; a scanned file reads as empty. */
export const COMPARE_FIELDS = ['Shipper', 'Consignee', 'Notify', 'Marks and numbers', 'Commodity description', 'Container nos', 'Package counts', 'Weight', 'Volume', 'Freight terms'] as const
export type CompareValues = Record<(typeof COMPARE_FIELDS)[number], string>
export type CompareField = (typeof COMPARE_FIELDS)[number]
/** 19 Dec (Ameya): a compare field's place, kept in bl_layout_hints as "cmp:<field>" for the SI or HBL draft (SQL 2043). */
export const cmpHintField = (f: CompareField) => `cmp:${f}`

/** What a person showed (or the text read at a kept place) as the compare value: tidied the way the reader tidies it. */
export function compareValueOf(field: CompareField, text: string): string {
  const t = text.replace(/\r/g, '').split('\n').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean)
  const one = t.join(' ')
  if (!one) return ''
  switch (field) {
    case 'Shipper': case 'Consignee': case 'Notify': return t[0]
    case 'Container nos': { const n = [...new Set((one.toUpperCase().match(/\b[A-Z]{4}\s?\d{6}\s?\d\b/g) ?? []).map((x) => x.replace(/\s/g, '')))]; return n.length ? n.join(', ') : one }
    case 'Package counts': return one.match(/\d[\d,]*/)?.[0].replace(/,/g, '') ?? one
    case 'Weight': return weightText(one) ?? one
    case 'Volume': { const v = one.match(/(\d+(?:[.,]\d+)?)/); return v ? `${v[1]} CBM` : one }
    case 'Freight terms': { const w = one.toUpperCase().match(/\b(PREPAID|COLLECT)\b/); return w ? w[1] : one }
    default: return one.slice(0, 300)
  }
}

