import { supabase } from './supabaseClient'
export { heldWords } from './proformaState'
import { OWED_WORD, type OwedPart } from './companyReport'

/**
 * What customers owe (F62, SQL 3360 and 3645: rks_customers_owe; RKS, and Kinetic by the switch owed_one_figure). One figure for Home, Invoicing, Finance and the Company report:
 * tax invoices and unpaid proformas (the tax invoice is made only once a proforma is paid), plus older invoices that stand only in Zoho.
 * What Kinetic and Fedrex owe is given apart and is never in the total. Someone without the Receivables page gets no Zoho part.
 */
export interface OwedLine { id: string; src: 'erp' | 'zoho'; part: OwedPart; no: string; kind: string; party_id: string | null; party: string; date: string | null; due: string | null; currency: string; balance: number; inr: number; ff: string | null; ref: string | null; days: number; /** Kinetic: the NVOCC booking (SQL 3645) */ nv?: string | null }
export interface AgentOwes { id: string; ref: string; agent: string | null; month: string; currency: string; balance: number; inr: number }
export interface HeldLine { id: string; no: string; party_id: string | null; party: string | null; date: string | null; currency: string; balance: number; inr: number; ff: string | null; nv: string | null; ref: string | null; state: string }
export interface OwedHeld { n: number; inr: number; by: Record<string, { n: number; inr: number }>; rows?: HeldLine[] }
export interface CustomersOwe { inr: number; n: number; customers: number; late_inr: number; late_n: number; parts: Partial<Record<OwedPart, { n: number; inr: number }>>; rows?: OwedLine[]
  /** kr/066 (SQL 4032): unpaid proformas that are not in the figure, because no approval stands on them. Absent until the SQL is run. */
  held?: OwedHeld
  /** Kinetic only: the parts in their own currency, freight and NVOCC, and (Admins) what agents owe on their statements. Agents are never in the total. */
  by_currency?: Record<string, number>; nvocc?: { n: number; inr: number }; freight?: { n: number; inr: number }; agents?: { n: number; inr: number; rows: AgentOwes[] } }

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
