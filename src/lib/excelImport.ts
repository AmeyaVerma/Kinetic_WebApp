import { containerNoProblem } from './containerNo'
import { gstinProblem } from './gstin'

/**
 * E1.12 Import from Excel: containers (onto one booking), invoice lines (as the booking's sell rate lines, which then prefill an invoice through the normal invoice
 * maths) and parties. Everything is checked in a PREVIEW first and nothing is written until the person confirms; a row with a problem is never written.
 * Pure functions only, so a unit test can load this file.
 */
export type ImportKind = 'containers' | 'lines' | 'parties'

export interface ImportSpec { label: string; columns: string[]; required: string[]; example: string[]; needsBooking: boolean }
export const IMPORT_SPECS: Record<ImportKind, ImportSpec> = {
  containers: { label: 'Containers (onto one booking)', columns: ['container_no', 'packages', 'net_weight_kg'], required: ['container_no'], example: ['CSQU3054383', '120 CTNS', '18000'], needsBooking: true },
  lines: { label: 'Invoice lines (sell rate lines of one booking)', columns: ['item_name', 'quantity', 'unit', 'currency', 'sell_rate', 'sac_hsn'], required: ['item_name', 'sell_rate'], example: ['Ocean freight', '1', 'NOS', 'USD', '1250', '996521'], needsBooking: true },
  parties: { label: 'Parties (customers, shippers, consignees)', columns: ['legal_name', 'party_type', 'gstin', 'pan', 'email', 'city', 'country'], required: ['legal_name'], example: ['Example Exports Pvt Ltd', 'Local', '27AABCK1234F1Z5', 'AABCK1234F', 'accounts@example.com', 'Mumbai', 'India'], needsBooking: false },
}

export const importTemplateCsv = (k: ImportKind) => `${IMPORT_SPECS[k].columns.join(',')}\n${IMPORT_SPECS[k].example.join(',')}\n`

export interface ImportRow { line: number; values: Record<string, string>; problems: string[] }
export interface ImportExisting { containers?: Set<string>; gstins?: Set<string>; legalNames?: Set<string> }

const MAX_NET_KG = 30000

export function checkImport(kind: ImportKind, table: string[][], existing: ImportExisting = {}): { headerProblems: string[]; rows: ImportRow[] } {
  const spec = IMPORT_SPECS[kind]
  const header = (table[0] ?? []).map((h) => h.trim().toLowerCase())
  const headerProblems: string[] = []
  for (const c of spec.columns.filter((c) => spec.required.includes(c))) if (!header.includes(c)) headerProblems.push(`Missing column "${c}".`)
  for (const h of header) if (h && !spec.columns.includes(h)) headerProblems.push(`Unknown column "${h}".`)
  const seen = new Set<string>()
  const rows: ImportRow[] = table.slice(1).map((cells, i) => {
    const values: Record<string, string> = {}
    header.forEach((h, idx) => { values[h] = (cells[idx] ?? '').trim() })
    const problems: string[] = []
    for (const r of spec.required) if (!values[r]) problems.push(`${r} is required.`)
    if (kind === 'containers' && values.container_no) {
      const no = values.container_no.toUpperCase().replace(/\s+/g, '')
      const p = containerNoProblem(no); if (p) problems.push(p)
      if (seen.has(no)) problems.push(`${no} appears twice in this file.`); seen.add(no)
      if (existing.containers?.has(no)) problems.push(`${no} is already on this booking.`)
      if (values.net_weight_kg && !(Number(values.net_weight_kg) > 0 && Number(values.net_weight_kg) <= MAX_NET_KG)) problems.push(`net_weight_kg must be a number up to ${MAX_NET_KG}.`)
    }
    if (kind === 'lines') {
      if (values.sell_rate && !(Number(values.sell_rate) >= 0)) problems.push('sell_rate must be a number.')
      if (values.quantity && !(Number(values.quantity) > 0)) problems.push('quantity must be above zero.')
      if (values.currency && !['INR', 'USD'].includes(values.currency.toUpperCase())) problems.push('currency must be INR or USD.')
    }
    if (kind === 'parties') {
      if (values.party_type && !['Local', 'Overseas', 'Control'].includes(values.party_type)) problems.push('party_type must be Local, Overseas or Control.')
      if (values.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(values.email)) problems.push('Email does not look right.')
      if (values.gstin) {
        const g = gstinProblem(values.gstin, values.pan); if (g) problems.push(g)
        const k = values.gstin.toUpperCase()
        if (seen.has('g:' + k)) problems.push(`GSTIN ${values.gstin} appears twice in this file.`); seen.add('g:' + k)
        if (existing.gstins?.has(k)) problems.push(`GSTIN ${values.gstin} already exists on another party.`)
      }
      if (values.legal_name) {
        const k = values.legal_name.toLowerCase()
        if (seen.has('n:' + k)) problems.push(`${values.legal_name} appears twice in this file.`); seen.add('n:' + k)
        if (existing.legalNames?.has(k)) problems.push(`${values.legal_name} already exists in the parties master.`)
      }
    }
    return { line: i + 2, values, problems }
  })
  return { headerProblems, rows }
}
