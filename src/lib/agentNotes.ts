import { supabase } from './supabaseClient'
import { monthTitle } from './soa'
import type { RebateInvoice } from './rksSoa'

/**
 * The debit notes to agents, for the Invoicing list (Siddharth, 29 Dec 2026): the ones made in Invoicing (SQL 4043), the rebate notes of the
 * SOAs and Kinetic's notes of a month. The database gives them to Admins only; for anybody else each answer is empty.
 */
export interface AgentNoteRow {
  id: string; from: 'agent_debit_notes' | 'soa_rebate_invoices' | 'kl_agent_notes'
  no: string; date: string; made: string; agent: string; currency: string; amount: number; cancelled: boolean
  /** the shipments it is for, by the id of the booking */ bookings: { id: string; ref: string }[]
  /** 11X20 */ boxes: string
  /** where its SOA is */ soa: string
}
type Raw = Omit<RebateInvoice, 'currency'> & { currency: string; status: string; created_at: string; agent_id: string; month?: string; kind?: string; soa_months?: { month: string } | null; kl_settlements?: { id: string; month: string } | null }
const BASE = 'id, agent_id, invoice_no, invoice_date, bill_to_name, currency, amount, status, created_at'

/** 2 x 20GP + 9 x 20GP -> 11X20 */
export function boxesOf(mixes: (string | null | undefined)[]): string {
  const by = new Map<string, number>()
  for (const m of mixes) for (const [, n, feet] of String(m ?? '').matchAll(/(\d+)\s*x\s*(\d{2})/gi)) by.set(feet, (by.get(feet) ?? 0) + Number(n))
  return [...by].sort(([a], [b]) => a.localeCompare(b)).map(([f, n]) => `${n}X${f}`).join(' + ')
}

export async function loadAgentNotes(tenantId: string, kinetic: boolean): Promise<AgentNoteRow[]> {
  const [made, rebates, months] = await Promise.all([
    supabase.from('agent_debit_notes').select(`${BASE}, kind, month, bls`).eq('tenant_id', tenantId).order('created_at', { ascending: false }).limit(500),
    supabase.from('soa_rebate_invoices').select(`${BASE}, soa_months(month)`).eq('tenant_id', tenantId).order('created_at', { ascending: false }).limit(500),
    kinetic ? supabase.from('kl_agent_notes').select(`${BASE}, kl_settlements(id, month)`).eq('tenant_id', tenantId).order('created_at', { ascending: false }).limit(500) : null,
  ])
  const rows = (from: AgentNoteRow['from'], data: unknown, soa: (r: Raw) => string): AgentNoteRow[] => ((data ?? []) as Raw[]).map((r) => ({
    id: r.id, from, no: r.invoice_no, date: r.invoice_date, made: r.created_at, agent: r.bill_to_name, currency: r.currency, amount: Number(r.amount), cancelled: r.status === 'Cancelled',
    bookings: (r.bls ?? []).filter((b) => b.ref).map((b) => ({ id: (b as { booking_id?: string }).booking_id ?? b.id, ref: b.ref })).filter((b, i, all) => all.findIndex((x) => x.ref === b.ref) === i),
    boxes: boxesOf((r.bls ?? []).map((b) => b.mix)), soa: soa(r),
  }))
  return [
    ...rows('agent_debit_notes', made.data, (r) => (r.kind === 'nvocc' ? '/soa/nvocc' : `/soa/${r.agent_id}/${String(r.month).slice(0, 7)}`)),
    ...rows('soa_rebate_invoices', rebates.data, (r) => (r.soa_months ? `/soa/${r.agent_id}/${r.soa_months.month.slice(0, 7)}` : '/soa')),
    ...rows('kl_agent_notes', months?.data, (r) => (r.kl_settlements ? `/soa/nvocc/${r.kl_settlements.id}` : '/soa/nvocc')),
  ]
}

/** The debit notes to agents that name one booking (Siddharth, 30 Dec 2026), for its Invoicing section. The database answers Admins only. `label` is that shipment as printed on the note. */
export async function loadBookingAgentNotes(tenantId: string, booking: { id: string; ref: string }, kinetic: boolean): Promise<{ rows: (AgentNoteRow & { label: string; count: number })[]; failed: boolean }> {
  const by = (t: AgentNoteRow['from'], cols: string, col: 'bls' | 'lines', has: object) => supabase.from(t).select(`${BASE}, ${cols}`).eq('tenant_id', tenantId).contains(col, JSON.stringify([has]))
  const got = await Promise.all([
    by('agent_debit_notes', 'kind, month, bls', 'bls', { booking_id: booking.id }),
    by('soa_rebate_invoices', 'lines, soa_months(month)', 'lines', { ref: booking.ref }),
    ...(kinetic ? [by('kl_agent_notes', 'lines, kl_settlements(id, month)', 'lines', { ref: booking.ref })] : []),
  ])
  const froms = ['agent_debit_notes', 'soa_rebate_invoices', 'kl_agent_notes'] as const
  const rows = got.flatMap(({ data }, i) => ((data ?? []) as unknown as (Raw & { lines?: { ref?: string | null; bl?: string | null }[] })[]).map((r) => {
    const mine = (r.bls ?? []).filter((b) => (b as { booking_id?: string }).booking_id === booking.id), refs = new Set((r.bls ?? r.lines ?? []).map((x) => x.ref).filter(Boolean))
    return {
      id: r.id, from: froms[i], no: r.invoice_no, date: r.invoice_date, made: r.created_at, agent: r.bill_to_name, currency: r.currency, amount: Number(r.amount), cancelled: r.status === 'Cancelled', bookings: [], boxes: boxesOf(mine.map((b) => b.mix)),
      soa: i === 0 ? (r.kind === 'nvocc' ? '/soa/nvocc' : `/soa/${r.agent_id}/${String(r.month).slice(0, 7)}`) : i === 1 ? (r.soa_months ? `/soa/${r.agent_id}/${r.soa_months.month.slice(0, 7)}` : '/soa') : r.kl_settlements ? `/soa/nvocc/${r.kl_settlements.id}` : '/soa/nvocc',
      label: mine.map((b) => (b as { label?: string }).label).filter(Boolean).join(', '), count: refs.size,
    }
  }))
  return { rows: rows.sort((a, b) => b.made.localeCompare(a.made)), failed: got.some((g) => g.error) }
}

/** Opens the PDF of one. Returns what went wrong, or null. */
export async function openAgentNoteRow(n: Pick<AgentNoteRow, 'id' | 'from'>): Promise<string | null> {
  if (n.from === 'agent_debit_notes') return (await import('../components/soa/AgentDebitNote')).openAgentNotePdf(n.id)
  const { data, error } = await supabase.from(n.from).select(n.from === 'kl_agent_notes' ? '*, kl_settlements(month)' : '*, soa_months(month)').eq('id', n.id).maybeSingle()
  if (error || !data) return error?.message ?? 'That debit note was not found.'
  const r = data as unknown as Raw & RebateInvoice, month = (r.kl_settlements ?? r.soa_months)?.month
  try { await (await import('./rksSoaFiles')).openRebateInvoicePdf(r, month ? monthTitle(month.slice(0, 7)) : '') } catch (e) { return e instanceof Error ? e.message : 'The PDF could not be made.' }
  return null
}
