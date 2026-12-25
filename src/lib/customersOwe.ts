import { supabase } from './supabaseClient'
import { OWED_WORD, type OwedPart } from './companyReport'

/**
 * What customers owe RKS (F62, SQL 3360: rks_customers_owe). One figure for Home, Invoicing, Finance and the Company report:
 * tax invoices and unpaid proformas (the tax invoice is made only once a proforma is paid), plus older invoices that stand only in Zoho.
 * What Kinetic and Fedrex owe is given apart and is never in the total. Someone without the Receivables page gets no Zoho part.
 */
export interface OwedLine { id: string; src: 'erp' | 'zoho'; part: OwedPart; no: string; kind: string; party_id: string | null; party: string; date: string | null; due: string | null; currency: string; balance: number; inr: number; ff: string | null; ref: string | null; days: number }
export interface CustomersOwe { inr: number; n: number; customers: number; late_inr: number; late_n: number; parts: Partial<Record<OwedPart, { n: number; inr: number }>>; rows?: OwedLine[] }

/** null when it could not be read or this person may not see it. */
export async function customersOwe(rows = false): Promise<CustomersOwe | null> {
  const { data, error } = await supabase.rpc('rks_customers_owe', { p_rows: rows })
  return error ? null : (data as CustomersOwe | null)
}

/** The invoices and proformas made here that are past their due date, with what is still to come on each: the Overdue tile and its list on Invoicing. */
export const overdueHere = (o: CustomersOwe | null, today: string): Map<string, number> | null =>
  o?.rows ? new Map(o.rows.filter((r) => r.src === 'erp' && r.part !== 'group' && !!r.due && r.due < today).map((r) => [r.id, Number(r.inr)])) : null

/** The parts as lines, in one order and with one set of words; empty parts are left out. Group companies come last and only when asked for. */
export function owedParts(o: Pick<CustomersOwe, 'parts'>, group = false): { part: OwedPart; label: string; n: number; inr: number }[] {
  return (['tax', 'proforma', 'zoho', ...(group ? ['group' as const] : [])] as OwedPart[]).flatMap((part) => { const p = o.parts[part]; return p?.n ? [{ part, label: OWED_WORD[part], n: p.n, inr: Number(p.inr) }] : [] })
}
