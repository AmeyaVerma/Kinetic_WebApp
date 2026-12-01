import { supabase } from './supabaseClient'
import type { ReportInput, SoaGiveback, SoaLine } from './soa'

const num = (v: unknown) => Number(v ?? 0)

export async function loadReportInput(fromYm: string, toYm: string): Promise<ReportInput> {
  const [{ data: ms }, { data: ag }] = await Promise.all([
    supabase.from('soa_months').select('id, agent_id, month').gte('month', `${fromYm}-01`).lte('month', `${toYm}-28`).limit(5000),
    supabase.from('agents').select('id, name').limit(5000),
  ])
  const months = new Map(((ms as { id: string; agent_id: string; month: string }[]) ?? []).map((m) => [m.id, { month: m.month, agentId: m.agent_id }]))
  const agents = new Map(((ag as { id: string; name: string }[]) ?? []).map((a) => [a.id, a.name]))
  const ids = [...months.keys()]
  const lines: SoaLine[] = []
  for (let i = 0; i < ids.length; i += 100) {
    const { data } = await supabase.from('soa_lines').select('id, month_id, agent_id, ff_shipment_id, section, kind, charge, container, qty, billed_usd, agreed_usd, status, source, note, port, bl_no, upload_id, source_row, container_no, invoice_no, overhead, accepted, original_month').in('month_id', ids.slice(i, i + 100)).limit(50000)
    lines.push(...((data as SoaLine[]) ?? []).map((l) => ({ ...l, billed_usd: num(l.billed_usd), agreed_usd: l.agreed_usd === null ? null : num(l.agreed_usd), qty: num(l.qty) })))
  }
  const givebacks: SoaGiveback[] = []
  for (let i = 0; i < ids.length; i += 100) {
    const { data } = await supabase.from('soa_giveback').select('id, soa_id, agent_id, booking_id, booking_ref, container_no, type, containers, agent_rate, line_billed_rate, days, rate_per_day, reason, owed_amount, line_invoice_no, invoice_file_path, matched, dispute_status, dispute_note, original_month, carried_from_id').in('soa_id', ids.slice(i, i + 100)).limit(50000)
    givebacks.push(...((data as SoaGiveback[]) ?? []).map((g) => ({ ...g, owed_amount: num(g.owed_amount) })))
  }
  const sids = [...new Set([...lines.map((l) => l.ff_shipment_id), ...givebacks.map((g) => g.booking_id)].filter(Boolean) as string[])]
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
  return { lines, givebacks, months, shipments, agents }
}

