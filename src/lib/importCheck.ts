import { containerNoProblem } from './containerNo'
import { gstinProblem } from './gstin'

/**
 * Dry-run checking for the go-live import files (REQ-036). Nothing here writes;
 * it reads a CSV, applies the same rules the database applies, and says for each
 * row whether it would be accepted and why not. The real files come later; these
 * are the templates and the checker they will go through.
 */

export type Entity = 'parties' | 'bookings' | 'invoices'

export interface Spec {
  label: string
  columns: string[]
  required: string[]
  example: string[]
}

export const SPECS: Record<Entity, Spec> = {
  parties: {
    label: 'Parties (customers, shippers, consignees)',
    columns: ['code', 'legal_name', 'display_name', 'gstin', 'pan', 'email', 'phone', 'city', 'country'],
    required: ['code', 'legal_name'],
    example: ['CUST-00999', 'Example Exports Pvt Ltd', 'Example Exports', '27AABCK1234F1Z5', 'AABCK1234F', 'accounts@example.com', '+91 22 5555 0000', 'Mumbai', 'India'],
  },
  bookings: {
    label: 'Bookings',
    columns: ['customer_code', 'direction', 'pol', 'pod', 'etd', 'eta', 'container_no', 'commodity', 'customer_reference'],
    required: ['customer_code', 'direction', 'pol', 'pod'],
    example: ['CUST-00999', 'Export', 'INNSA', 'AEJEA', '2026-12-10', '2026-12-18', 'CSQU3054383', 'Tiles', 'PO-1234'],
  },
  invoices: {
    label: 'Invoice records (raised in Zoho)',
    columns: ['zoho_invoice_no', 'booking_ref', 'kind', 'amount', 'currency', 'bill_to'],
    required: ['zoho_invoice_no', 'amount', 'currency'],
    example: ['ZI-2026-0001', 'KLNVO2627000001', 'freight_and_locals', '125000', 'INR', 'Example Exports Pvt Ltd'],
  },
}

export function templateCsv(e: Entity): string {
  const s = SPECS[e]
  return [s.columns.join(','), s.example.join(',')].join('\n') + '\n'
}

/** A small CSV reader: quoted fields, doubled quotes, commas and newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cur = ''
  let q = false
  const src = text.replace(/^﻿/, '')
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (q) {
      if (c === '"' && src[i + 1] === '"') { cur += '"'; i++ } else if (c === '"') q = false
      else cur += c
    } else if (c === '"') q = true
    else if (c === ',') { row.push(cur); cur = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++
      row.push(cur); cur = ''
      if (row.some((x) => x.trim() !== '')) rows.push(row)
      row = []
    } else cur += c
  }
  row.push(cur)
  if (row.some((x) => x.trim() !== '')) rows.push(row)
  return rows
}

export interface RowResult {
  line: number
  values: Record<string, string>
  problems: string[]
}

const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(v).getTime())

/** Row-level checks that need no database. Existing keys let it flag rows already in the system. */
export function checkRows(
  e: Entity,
  table: string[][],
  existing: { codes?: Set<string>; gstins?: Set<string>; bookingRefs?: Set<string>; zohoNos?: Set<string>; customerCodes?: Set<string> },
): { header: string[]; results: RowResult[]; headerProblems: string[] } {
  const spec = SPECS[e]
  const header = (table[0] ?? []).map((h) => h.trim().toLowerCase())
  const headerProblems: string[] = []
  for (const c of spec.columns) if (!header.includes(c)) headerProblems.push(`Missing column "${c}".`)
  for (const h of header) if (h && !spec.columns.includes(h)) headerProblems.push(`Unknown column "${h}".`)
  const seen = new Set<string>()
  const results: RowResult[] = []
  table.slice(1).forEach((cells, i) => {
    const values: Record<string, string> = {}
    header.forEach((h, idx) => { values[h] = (cells[idx] ?? '').trim() })
    const problems: string[] = []
    for (const r of spec.required) if (!values[r]) problems.push(`${r} is required.`)

    if (e === 'parties') {
      const code = values.code
      if (code) {
        if (seen.has('c:' + code.toUpperCase())) problems.push(`Code ${code} appears twice in this file.`)
        seen.add('c:' + code.toUpperCase())
        if (existing.codes?.has(code.toUpperCase())) problems.push(`Code ${code} already exists.`)
      }
      if (values.gstin) {
        const g = gstinProblem(values.gstin, values.pan)
        if (g) problems.push(g)
        if (seen.has('g:' + values.gstin.toUpperCase())) problems.push(`GSTIN ${values.gstin} appears twice in this file.`)
        seen.add('g:' + values.gstin.toUpperCase())
        if (existing.gstins?.has(values.gstin.toUpperCase())) problems.push(`GSTIN ${values.gstin} already exists on another party.`)
      }
      if (values.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(values.email)) problems.push('Email does not look right.')
    }
    if (e === 'bookings') {
      if (values.direction && !['Export', 'Import'].includes(values.direction)) problems.push('direction must be Export or Import.')
      if (values.customer_code && existing.customerCodes && !existing.customerCodes.has(values.customer_code.toUpperCase())) problems.push(`Customer ${values.customer_code} is not in the parties master.`)
      if (values.etd && !isDate(values.etd)) problems.push('etd must be a date like 2026-12-10.')
      if (values.eta && !isDate(values.eta)) problems.push('eta must be a date like 2026-12-18.')
      if (isDate(values.etd) && isDate(values.eta) && values.eta < values.etd) problems.push('ETA cannot be before ETD.')
      if (values.container_no) {
        const c = containerNoProblem(values.container_no)
        if (c) problems.push(c)
        if (seen.has('k:' + values.container_no.toUpperCase())) problems.push(`Container ${values.container_no} appears twice in this file.`)
        seen.add('k:' + values.container_no.toUpperCase())
      }
    }
    if (e === 'invoices') {
      if (values.zoho_invoice_no) {
        if (seen.has('z:' + values.zoho_invoice_no)) problems.push(`Zoho invoice ${values.zoho_invoice_no} appears twice in this file.`)
        seen.add('z:' + values.zoho_invoice_no)
        if (existing.zohoNos?.has(values.zoho_invoice_no)) problems.push(`Zoho invoice ${values.zoho_invoice_no} is already recorded.`)
      }
      if (values.amount && !(Number(values.amount) >= 0)) problems.push('amount must be a number.')
      if (values.currency && !['INR', 'USD'].includes(values.currency)) problems.push('currency must be INR or USD.')
      if (values.kind && !['freight_and_locals', 'document'].includes(values.kind)) problems.push('kind must be freight_and_locals or document.')
      if (values.booking_ref && existing.bookingRefs && !existing.bookingRefs.has(values.booking_ref)) problems.push(`Booking ${values.booking_ref} does not exist.`)
    }
    results.push({ line: i + 2, values, problems })
  })
  return { header, results, headerProblems }
}
