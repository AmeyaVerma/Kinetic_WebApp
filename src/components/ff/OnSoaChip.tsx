import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { monthTitle } from '../../lib/soa'

interface Row { month_id: string; n: number; billed: number }
interface MonthInfo { id: string; agent_id: string; month: string; status: string }

/** Admin only (the database returns nothing to anyone else): "On SOA: <agent>, <month> <year>" for the SOA lines tied to this booking. */
export function OnSoaChip({ shipmentId }: { shipmentId: string | null }) {
  const user = useCurrentUser()
  const role = String(useAuthStore((s) => s.viewAsRole) ?? user?.role ?? '')
  const [rows, setRows] = useState<{ info: MonthInfo; agent: string; n: number }[]>([])
  useEffect(() => {
    if (role !== 'admin' || !shipmentId) return
    void (async () => {
      const { data: ls } = await supabase.from('soa_lines').select('month_id').eq('ff_shipment_id', shipmentId).limit(500)
      const counts = new Map<string, number>()
      for (const l of (ls as Pick<Row, 'month_id'>[]) ?? []) counts.set(l.month_id, (counts.get(l.month_id) ?? 0) + 1)
      if (!counts.size) { setRows([]); return }
      const { data: ms } = await supabase.from('soa_months').select('id, agent_id, month, status').in('id', [...counts.keys()])
      const months = (ms as MonthInfo[]) ?? []
      const { data: ag } = await supabase.from('agents').select('id, name').in('id', [...new Set(months.map((m) => m.agent_id))])
      const names = new Map(((ag as { id: string; name: string }[]) ?? []).map((a) => [a.id, a.name]))
      setRows(months.map((info) => ({ info, agent: names.get(info.agent_id) ?? 'Agent', n: counts.get(info.id) ?? 0 })).sort((a, b) => a.info.month.localeCompare(b.info.month)))
    })()
  }, [role, shipmentId])
  if (role !== 'admin' || !rows.length) return null
  return (
    <>
      {rows.map((r) => (
        <Link key={r.info.id} to={`/soa/${r.info.agent_id}/${r.info.month.slice(0, 7)}`} className="rounded-badge bg-[#EEF2FF] px-2 py-0.5 text-xs font-semibold text-[#0B44B8] hover:underline" title={`${r.n} line(s) · ${r.info.status}`}>
          On SOA: {r.agent}, {monthTitle(r.info.month.slice(0, 7))}
        </Link>
      ))}
    </>
  )
}
