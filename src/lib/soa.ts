import { supabase } from './supabaseClient'

/**
 * RKS Phase 9: the Statement of Account. Every figure is defined here once and returns the rows behind it, so a card, a chart
 * and the shipment table can never disagree. Admin only: the database refuses everyone else, these helpers only read what it allows.
 */
export type SoaSection = 'A' | 'B' | 'C' | 'D' | 'E'
export const SECTIONS: [SoaSection, string][] = [['A', 'Exports'], ['B', 'Imports'], ['C', 'Transhipment'], ['D', 'Detention / demurrage'], ['E', 'Other bills']]
export const SECTION_NAME = Object.fromEntries(SECTIONS) as Record<SoaSection, string>

export interface SoaMonth {
  id: string; agent_id: string; month: string; status: 'Draft' | 'Final'; opening_balance: number | null; opening_typed: boolean
  net_payable: number | null; finalised_by: string | null; finalised_at: string | null
}
export interface SoaLine {
  id: string; month_id: string; agent_id: string; ff_shipment_id: string | null; section: SoaSection; kind: 'collection' | 'expense'
  charge: string; container: '20' | '40' | null; qty: number; billed_usd: number; agreed_usd: number | null
  status: 'Matching' | 'Above agreed' | 'No agreed rate'; source: 'booking' | 'invoice' | 'bill' | 'dd' | 'manual'; note: string | null
}
export interface SoaDdRow { id: string; ff_shipment_id: string; container_no: string; container: '20' | '40' | null; free_days: number | null; days_used: number | null; rate_per_day: number | null; amount: number | null }
export interface SoaAgreement { id: string; agent_id: string; ref: string; valid_from: string; valid_to: string | null; created_at: string }
export interface SoaRate { id: string; agreement_id: string; charge_name: string; container: '20' | '40'; rate: number }
export interface SoaAgreementDd { id: string; agreement_id: string; container: '20' | '40'; free_days: number; rate_per_day: number }

const num = (v: unknown) => Number(v ?? 0)
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

/** The Summary table: per section collections, expenses, balance and the lines still to review (anything not Matching). */
export function summarise(lines: SoaLine[], opening: number | null) {
  const rows = SECTIONS.map(([s, label]) => {
    const mine = lines.filter((l) => l.section === s)
    const collections = r2(mine.filter((l) => l.kind === 'collection').reduce((n, l) => n + num(l.billed_usd), 0))
    const expenses = r2(mine.filter((l) => l.kind === 'expense').reduce((n, l) => n + num(l.billed_usd), 0))
    return { section: s, label, collections, expenses, balance: r2(collections - expenses), review: mine.filter((l) => l.status !== 'Matching').length }
  })
  const collections = r2(rows.reduce((n, r) => n + r.collections, 0))
  const expenses = r2(rows.reduce((n, r) => n + r.expenses, 0))
  const balance = r2(collections - expenses)
  return { rows, collections, expenses, balance, opening, net: r2(balance + (opening ?? 0)) }
}
export const statusCounts = (lines: SoaLine[]) => ({
  matching: lines.filter((l) => l.status === 'Matching').length,
  above: lines.filter((l) => l.status === 'Above agreed').length,
  noRate: lines.filter((l) => l.status === 'No agreed rate').length,
})

/* ── Reports (Screen 1) ─────────────────────────────────────────── */
export interface ReportInput { lines: SoaLine[]; months: Map<string, { month: string; agentId: string }>; shipments: Map<string, { ref: string; pol: string; containers: number }>; agents: Map<string, string> }
export interface ReportRow { key: string; ref: string; agentId: string; agent: string; pol: string; containers: number; collections: number; expenses: number; profit: number; perContainer: number | null }

/** One row per shipment per agent (lines with no booking sit in one "No booking" row per agent). Filters narrow the lines first. */
export function reportRows(inp: ReportInput, f: { agentId?: string; month?: string; year?: string }): ReportRow[] {
  const keep = inp.lines.filter((l) => {
    const m = inp.months.get(l.month_id)
    if (!m) return false
    return (!f.agentId || m.agentId === f.agentId) && (!f.year || m.month.startsWith(f.year)) && (!f.month || m.month.slice(5, 7) === f.month)
  })
  const by = new Map<string, ReportRow>()
  for (const l of keep) {
    const ag = inp.months.get(l.month_id)!.agentId
    const key = `${l.ff_shipment_id ?? 'none'}:${ag}`
    const sh = l.ff_shipment_id ? inp.shipments.get(l.ff_shipment_id) : undefined
    const row = by.get(key) ?? { key, ref: sh?.ref ?? 'No booking', agentId: ag, agent: inp.agents.get(ag) ?? '—', pol: sh?.pol || '—', containers: sh?.containers ?? 0, collections: 0, expenses: 0, profit: 0, perContainer: null }
    if (l.kind === 'collection') row.collections = r2(row.collections + num(l.billed_usd)); else row.expenses = r2(row.expenses + num(l.billed_usd))
    by.set(key, row)
  }
  return [...by.values()].map((r) => ({ ...r, profit: r2(r.collections - r.expenses), perContainer: r.containers > 0 ? r2((r.collections - r.expenses) / r.containers) : null }))
    .sort((a, b) => a.ref.localeCompare(b.ref))
}
export function reportTotals(rows: ReportRow[]) {
  const collections = r2(rows.reduce((n, r) => n + r.collections, 0))
  const expenses = r2(rows.reduce((n, r) => n + r.expenses, 0))
  const containers = rows.reduce((n, r) => n + r.containers, 0)
  const profit = r2(collections - expenses)
  return { collections, expenses, profit, containers, avgPerContainer: containers > 0 ? Math.round((profit / containers) * 10) / 10 : null }
}
export const profitByAgent = (rows: ReportRow[]) => {
  const t = new Map<string, number>()
  for (const r of rows) t.set(r.agent, r2((t.get(r.agent) ?? 0) + r.profit))
  return [...t.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
}
/** The six months up to and including the last month that has lines (or the current month), each with its profit. */
export function profitByMonth(inp: ReportInput, f: { agentId?: string; year?: string }, today = new Date()) {
  const keep = inp.lines.filter((l) => { const m = inp.months.get(l.month_id); return !!m && (!f.agentId || m.agentId === f.agentId) && (!f.year || m.month.startsWith(f.year)) })
  const t = new Map<string, number>()
  for (const l of keep) { const ym = inp.months.get(l.month_id)!.month.slice(0, 7); t.set(ym, r2((t.get(ym) ?? 0) + (l.kind === 'collection' ? 1 : -1) * num(l.billed_usd))) }
  const last = [...t.keys()].sort().pop() ?? today.toISOString().slice(0, 7)
  const out: [string, number][] = []
  for (let i = 5; i >= 0; i--) { const d = new Date(Date.UTC(Number(last.slice(0, 4)), Number(last.slice(5, 7)) - 1 - i, 1)); const ym = d.toISOString().slice(0, 7); out.push([ym, t.get(ym) ?? 0]) }
  return out
}
/** Port of loading share of profit: the top three and the rest as Others (only positive profit is shared). */
export function profitByPol(rows: ReportRow[]) {
  const t = new Map<string, number>()
  for (const r of rows) if (r.profit > 0) t.set(r.pol, r2((t.get(r.pol) ?? 0) + r.profit))
  const sorted = [...t.entries()].sort((a, b) => b[1] - a[1])
  const total = sorted.reduce((n, x) => n + x[1], 0)
  const top = sorted.slice(0, 3)
  const others = sorted.slice(3).reduce((n, x) => n + x[1], 0)
  const parts = [...top, ...(others > 0 ? ([['Others', r2(others)]] as [string, number][]) : [])]
  return parts.map(([label, v]) => ({ label, value: v, pct: total > 0 ? Math.round((v / total) * 100) : 0 }))
}

export async function loadReportInput(year: string): Promise<ReportInput> {
  const [{ data: ms }, { data: ag }] = await Promise.all([
    supabase.from('soa_months').select('id, agent_id, month').gte('month', `${year}-01-01`).lte('month', `${year}-12-31`).limit(5000),
    supabase.from('agents').select('id, name').limit(5000),
  ])
  const months = new Map(((ms as { id: string; agent_id: string; month: string }[]) ?? []).map((m) => [m.id, { month: m.month, agentId: m.agent_id }]))
  const agents = new Map(((ag as { id: string; name: string }[]) ?? []).map((a) => [a.id, a.name]))
  const ids = [...months.keys()]
  const lines: SoaLine[] = []
  for (let i = 0; i < ids.length; i += 100) {
    const { data } = await supabase.from('soa_lines').select('id, month_id, agent_id, ff_shipment_id, section, kind, charge, container, qty, billed_usd, agreed_usd, status, source, note').in('month_id', ids.slice(i, i + 100)).limit(50000)
    lines.push(...((data as SoaLine[]) ?? []).map((l) => ({ ...l, billed_usd: num(l.billed_usd), agreed_usd: l.agreed_usd === null ? null : num(l.agreed_usd), qty: num(l.qty) })))
  }
  const sids = [...new Set(lines.map((l) => l.ff_shipment_id).filter(Boolean) as string[])]
  const shipments = new Map<string, { ref: string; pol: string; containers: number }>()
  for (let i = 0; i < sids.length; i += 100) {
    const part = sids.slice(i, i + 100)
    const [{ data: ss }, { data: cs }] = await Promise.all([
      supabase.from('ff_shipments').select('id, ref, port_of_loading, origin').in('id', part),
      supabase.from('ff_containers').select('ff_shipment_id').in('ff_shipment_id', part).limit(100000),
    ])
    const cnt = new Map<string, number>()
    for (const c of (cs as { ff_shipment_id: string }[]) ?? []) cnt.set(c.ff_shipment_id, (cnt.get(c.ff_shipment_id) ?? 0) + 1)
    for (const s of (ss as { id: string; ref: string; port_of_loading: string | null; origin: string | null }[]) ?? []) shipments.set(s.id, { ref: s.ref, pol: s.port_of_loading ?? s.origin ?? '', containers: cnt.get(s.id) ?? 0 })
  }
  return { lines, months, shipments, agents }
}

/** A CSV the Excel button saves (opens in Excel). */
export function saveCsv(filename: string, rows: (string | number | null)[][]) {
  const esc = (v: string | number | null) => { const s = v === null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
  const blob = new Blob(['﻿' + rows.map((r) => r.map(esc).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename.endsWith('.csv') ? filename : filename + '.csv'; document.body.appendChild(a); a.click(); a.remove()
}

export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const monthTitle = (ym: string) => `${MONTH_NAMES[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`
