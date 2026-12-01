
/**
 * RKS Phase 9: the Statement of Account. Every figure is defined here once and returns the rows behind it, so a card, a chart
 * and the shipment table can never disagree. Admin only: the database refuses everyone else, these helpers only read what it allows.
 */
export type SoaSection = 'A' | 'B' | 'C' | 'D' | 'E'
export const SECTIONS: [SoaSection, string][] = [['A', 'Exports'], ['B', 'Imports'], ['C', 'Transhipment'], ['D', 'Detention / demurrage'], ['E', 'Other bills']]
export const SECTION_NAME = Object.fromEntries(SECTIONS) as Record<SoaSection, string>

export interface SoaMonth {
  id: string; agent_id: string; month: string; status: 'Draft' | 'Reopened' | 'Finalised' | 'Completed'; opening_balance: number | null; opening_typed: boolean
  net_payable: number | null; finalised_by: string | null; finalised_at: string | null; currency: string
  receipt_path: string | null; receipt_name: string | null; receipt_at: string | null; completed_by: string | null; completed_at: string | null
}
export interface SoaLine {
  id: string; month_id: string; agent_id: string; ff_shipment_id: string | null; section: SoaSection; kind: 'collection' | 'expense'
  charge: string; container: '20' | '40' | null; qty: number; billed_usd: number; agreed_usd: number | null
  status: 'Matching' | 'Above agreed' | 'Below agreed' | 'No agreed rate' | 'Not matched'; source: 'typed' | 'uploaded' | 'dd' | 'manual'; note: string | null
  port: string; bl_no: string | null; upload_id: string | null; source_row: number | null
  container_no: string | null; invoice_no: string | null; extra: Record<string, unknown>; overhead: boolean; overhead_reason: string | null; accepted: boolean; accept_reason: string | null
}
export interface SoaDdRow { id: string; ff_shipment_id: string; container_no: string; container: '20' | '40' | null; free_days: number | null; days_used: number | null; rate_per_day: number | null; amount: number | null; bl_no: string | null; vessel: string | null; slabs: { days: number; rate: number }[] | null; commission_pct: number | null; recovery: number | null }
export interface SoaAgreement { id: string; agent_id: string; port: string; ref: string; valid_from: string; valid_to: string | null; created_at: string }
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
    return { section: s, label, collections, expenses, balance: r2(collections - expenses), review: mine.filter((l) => l.status !== 'Matching' && !l.accepted && !l.overhead).length }
  })
  const collections = r2(rows.reduce((n, r) => n + r.collections, 0))
  const expenses = r2(rows.reduce((n, r) => n + r.expenses, 0))
  const balance = r2(collections - expenses)
  return { rows, collections, expenses, balance, opening, net: r2(balance + (opening ?? 0)) }
}
export const statusCounts = (lines: SoaLine[]) => ({
  matching: lines.filter((l) => l.status === 'Matching').length,
  above: lines.filter((l) => l.status === 'Above agreed').length,
  below: lines.filter((l) => l.status === 'Below agreed').length,
  noRate: lines.filter((l) => l.status === 'No agreed rate').length,
  notMatched: lines.filter((l) => l.status === 'Not matched').length,
})

/** Reporting periods (I13): a month, a calendar quarter, a financial year (April to March) or a calendar year. Returns inclusive YYYY-MM bounds. */
export type PeriodKind = 'month' | 'quarter' | 'fy' | 'year'
export function periodRange(kind: PeriodKind, year: string, month: string): { from: string; to: string } {
  const y = Number(year), mo = month ? Number(month) : 0
  const ym = (yy: number, mm: number) => `${yy}-${String(mm).padStart(2, '0')}`
  if (kind === 'month' && mo) return { from: ym(y, mo), to: ym(y, mo) }
  if (kind === 'quarter' && mo) { const q0 = Math.floor((mo - 1) / 3) * 3 + 1; return { from: ym(y, q0), to: ym(y, q0 + 2) } }
  if (kind === 'fy') { const start = mo && mo < 4 ? y - 1 : y; return { from: ym(start, 4), to: ym(start + 1, 3) } }
  return { from: ym(y, 1), to: ym(y, 12) }
}
export const periodLabel = (kind: PeriodKind, r: { from: string; to: string }) => (kind === 'fy' ? `FY ${r.from.slice(0, 4)}-${String(Number(r.from.slice(0, 4)) + 1).slice(2)}` : r.from === r.to ? monthTitle(r.from) : `${MONTH_NAMES[Number(r.from.slice(5, 7)) - 1].slice(0, 3)} to ${MONTH_NAMES[Number(r.to.slice(5, 7)) - 1].slice(0, 3)} ${r.to.slice(0, 4)}`)

/* ── Reports (Screen 1) ─────────────────────────────────────────── */
export interface ReportInput { lines: SoaLine[]; months: Map<string, { month: string; agentId: string }>; shipments: Map<string, { ref: string; pol: string; containers: number }>; agents: Map<string, string> }
export interface ReportRow { key: string; ref: string; agentId: string; agent: string; pol: string; containers: number; collections: number; expenses: number; profit: number; perContainer: number | null }

/** One row per shipment per agent (lines with no booking sit in one "No booking" row per agent). Filters narrow the lines first. */
export function filterLines(inp: ReportInput, f: { agentId?: string; month?: string; year?: string; from?: string; to?: string }): SoaLine[] {
  return inp.lines.filter((l) => {
    const m = inp.months.get(l.month_id)
    if (!m) return false
    return (!f.agentId || m.agentId === f.agentId) && inPeriod(m.month, f)
  })
}
const inPeriod = (month: string, f: { month?: string; year?: string; from?: string; to?: string }) =>
  f.from && f.to ? month.slice(0, 7) >= f.from && month.slice(0, 7) <= f.to : (!f.year || month.startsWith(f.year)) && (!f.month || month.slice(5, 7) === f.month)
/** Cards: every line counts, matched or not. Rows (shipment table, charts by POL and per container) use matched lines only. */
export function cardTotals(lines: SoaLine[], rows: ReportRow[]) {
  const collections = r2(lines.filter((l) => l.kind === 'collection').reduce((n, l) => n + num(l.billed_usd), 0))
  const expenses = r2(lines.filter((l) => l.kind === 'expense').reduce((n, l) => n + num(l.billed_usd), 0))
  const profit = r2(collections - expenses)
  const matched = reportTotals(rows)
  return { collections, expenses, profit, containers: matched.containers, avgPerContainer: matched.avgPerContainer, notMatched: lines.filter((l) => !l.ff_shipment_id).length }
}
export function reportRows(inp: ReportInput, f: { agentId?: string; month?: string; year?: string; from?: string; to?: string }): ReportRow[] {
  const keep = inp.lines.filter((l) => {
    if (!l.ff_shipment_id) return false
    const m = inp.months.get(l.month_id)
    if (!m) return false
    return (!f.agentId || m.agentId === f.agentId) && inPeriod(m.month, f)
  })
  const by = new Map<string, ReportRow>()
  for (const l of keep) {
    const ag = inp.months.get(l.month_id)!.agentId
    const key = `${l.ff_shipment_id}:${ag}`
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

/** A CSV the Excel button saves (opens in Excel). */
export async function saveCsv(filename: string, rows: (string | number | null)[][]) {
  // loaded when used, so the pure SOA logic (and its unit test) never pulls in the database client
  const { exportRefusal, logExport } = await import('./exportLog')
  const refusal = await exportRefusal((rows[0] ?? []).map(String))
  if (refusal) { window.alert(refusal); return }
  logExport('csv', filename, rows.length)
  const esc = (v: string | number | null) => { const s = v === null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
  const blob = new Blob(['﻿' + rows.map((r) => r.map(esc).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename.endsWith('.csv') ? filename : filename + '.csv'; document.body.appendChild(a); a.click(); a.remove()
}

export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const monthTitle = (ym: string) => `${MONTH_NAMES[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`
