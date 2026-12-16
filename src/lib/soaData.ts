import { supabase } from './supabaseClient'
import type { ReportInput, SoaGiveback, SoaLine } from './soa'
import { isPrepaidTerms } from './agentRates'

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
  // 7 Dec (Phase 15): the rebate comes FROM the agent, so it is money the agent owes us: a collection on that agent's SOA (it was an expense). Buy and Rebate sit in Admin-only tables, so for anyone else this finds nothing.
  // One synthetic expense line per booking, in USD, shown on the booking's first SOA line (same month and agent). Approved vendor bills stay off the SOA.
  const bookingIds = [...new Set(lines.map((l) => l.ff_shipment_id).filter(Boolean) as string[])]
  for (let i = 0; i < bookingIds.length; i += 100) {
    const part = bookingIds.slice(i, i + 100)
    // R2: rebate per unit x containers of that type, from the Admin-only agent rates (USD lines)
    // 16 Dec: a prepaid booking carries no rebate (Sell and Buy only); rebate_rate is the typed Rebate from agent and Buy = Payable to line − Rebate (SQL 1243)
    const [{ data: ar }, { data: cn }, { data: tm }] = await Promise.all([
      supabase.from('ff_agent_rates').select('ff_shipment_id, container_type, rebate_rate').in('ff_shipment_id', part).eq('currency', 'USD').limit(20000),
      supabase.from('ff_containers').select('ff_shipment_id, size_type').in('ff_shipment_id', part).limit(100000),
      supabase.from('ff_shipments').select('id, mbl_freight_terms, freight_terms').in('id', part),
    ])
    const prepaid = new Set(((tm as { id: string; mbl_freight_terms: string | null; freight_terms: string | null }[]) ?? []).filter((t) => isPrepaidTerms(t.mbl_freight_terms, t.freight_terms)).map((t) => t.id))
    const ars = ((ar as { ff_shipment_id: string; container_type: string; rebate_rate: number }[]) ?? []).filter((r) => !prepaid.has(r.ff_shipment_id))
    if (ars.length === 0) continue
    const cnt = new Map<string, number>()
    for (const c of (cn as { ff_shipment_id: string; size_type: string | null }[]) ?? []) { const k = `${c.ff_shipment_id}|${c.size_type}`; cnt.set(k, (cnt.get(k) ?? 0) + 1) }
    const per = new Map<string, number>()
    for (const r of ars) per.set(r.ff_shipment_id, (per.get(r.ff_shipment_id) ?? 0) + (cnt.get(`${r.ff_shipment_id}|${r.container_type}`) ?? 0) * num(r.rebate_rate))
    for (const [sid, amt] of per) {
      if (amt <= 0) continue
      const first = lines.find((l) => l.ff_shipment_id === sid)
      if (!first) continue
      lines.push({ ...first, id: `rebate-${sid}`, kind: 'collection', charge: 'Rebate from agent', container: null, qty: 1, billed_usd: Math.round(amt * 100) / 100, agreed_usd: null, status: 'Matching', source: 'manual', note: 'From the booking rates', bl_no: null, upload_id: null, source_row: null, container_no: null, invoice_no: null, extra: {}, overhead: false, overhead_reason: null, accepted: true, accept_reason: null })
    }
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

