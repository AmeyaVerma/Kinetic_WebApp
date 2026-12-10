import { pdfLines } from './blReader'
import { parseBl } from './blParse'
import { signedUrl, type DocFile } from './ffDocs'

/** A25: the ten fields compared between an SI and a BL draft (or an MBL and an HBL). Values are read from the PDF's text layer; a scanned file reads as empty. */
export const COMPARE_FIELDS = ['Shipper', 'Consignee', 'Notify', 'Marks and numbers', 'Commodity description', 'Container nos', 'Package counts', 'Weight', 'Volume', 'Freight terms'] as const
export type CompareValues = Record<(typeof COMPARE_FIELDS)[number], string>

const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9.]+/g, ' ').trim()
export const sameValue = (a: string, b: string) => norm(a) === norm(b)

function after(lines: string[], label: RegExp, take = 3): string {
  const i = lines.findIndex((l) => label.test(l))
  if (i < 0) return ''
  const first = lines[i].replace(new RegExp(`^.*?(${label.source})\\s*[:\\-]?`, 'i'), '').trim()
  const rest = lines.slice(i + 1, i + 1 + take).filter((l) => !/^(SHIPPER|CONSIGNEE|NOTIFY|PORT OF|VESSEL|VOYAGE|MARKS|DESCRIPTION|GROSS|NET|MEASUREMENT|FREIGHT)/i.test(l))
  return [first, ...rest].filter(Boolean).join(' ').slice(0, 300)
}

export async function readCompare(file: DocFile): Promise<{ values: CompareValues; scanned: boolean }> {
  const empty = Object.fromEntries(COMPARE_FIELDS.map((f) => [f, ''])) as CompareValues
  const isPdf = (file.content_type ?? '').includes('pdf') || /\.pdf$/i.test(file.file_name)
  const url = await signedUrl(file.storage_path)
  if (!isPdf || !url) return { values: empty, scanned: true }
  const buf = await (await fetch(url)).arrayBuffer()
  const lines = await pdfLines(buf)
  const text = lines.map((l) => l.text)
  if (text.join('').replace(/\s/g, '').length < 40) return { values: empty, scanned: true }
  const { read } = parseBl(lines)
  const all = text.join(' ')
  const cons = [...new Set((all.match(/\b[A-Z]{4}\d{7}\b/g) ?? []))]
  const vol = all.match(/(\d+(?:[.,]\d+)?)\s*(CBM|M3|CUBIC)/i)
  const terms = all.match(/\b(FREIGHT\s+)?(PREPAID|COLLECT)\b/i)
  return {
    scanned: false,
    values: {
      Shipper: read.shipper ?? '', Consignee: read.consignee ?? '', Notify: read.notify_party ?? '',
      'Marks and numbers': after(text, /MARKS\s*(AND|&)\s*NUMBERS?/i, 2),
      'Commodity description': after(text, /(DESCRIPTION OF (GOODS|PACKAGES)|COMMODITY)/i, 3),
      'Container nos': cons.join(', '), 'Package counts': read.packages ?? '', Weight: read.gross_weight_kg ?? '',
      Volume: vol ? `${vol[1]} CBM` : '', 'Freight terms': terms ? terms[2].toUpperCase() : '',
    },
  }
}
