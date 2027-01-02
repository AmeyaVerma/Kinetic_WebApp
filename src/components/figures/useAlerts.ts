import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { alertsOf, type Alerts, type LineOver } from '../../lib/alerts'
import { linkNames, readFrom, spanOf, type CompanyFigures } from '../../lib/companyFigures'
import type { CustomerData } from '../../lib/customerFigures'
import { todayIso } from '../ops/format'

interface Got { c: CustomerData; over: LineOver[]; floor: number | null }
const kept = new Map<string, Got>()
export interface AlertsRead extends Alerts { floor: number | null; /** customers with a credit limit */ limits: number; today: string }
/** What is out of line now. undefined = loading, null = could not be read. Admins only: SQL 4082, 4084 and 4086 refuse everyone else. */
export function useAlerts(d: CompanyFigures | null | undefined): { a: AlertsRead | null | undefined; read: () => Promise<void> } {
  const company = useAuthStore((s) => s.activeCompanyId) ?? '', [got, setGot] = useState<{ key: string; x: Got | null } | null>(null)
  const read = useCallback(async () => {
    let x: Got | null = null
    try {
      const [c, o, f] = await Promise.all([supabase.rpc('customer_figures', { p_from: readFrom(spanOf('fy', todayIso()), todayIso()) }), supabase.rpc('line_over_payable'), supabase.rpc('admin_figures_read')])
      if (!c.error && !o.error && !f.error) {
        const floor = (f.data as { key: string; scope: string; value: number }[]).find((r) => r.key === 'margin_floor' && !r.scope)
        x = { c: c.data as CustomerData, over: (o.data as LineOver[]).map((r) => ({ ...r, billed: Number(r.billed), payable: Number(r.payable), excess: Number(r.excess) })), floor: floor ? Number(floor.value) : null }
      }
    } catch { /* said on the page */ }
    if (x) { kept.clear(); kept.set(company, x) }
    setGot({ key: company, x })
  }, [company])
  useEffect(() => { void read() }, [read])
  const x = got?.key === company ? got.x : kept.get(company)
  const a = useMemo(() => {
    if (d === null || x === null) return null
    if (!d || !x) return undefined
    const ids = [...x.c.terms, ...x.c.pays.map((p) => ({ id: p.cid, name: p.party })), ...x.c.owed.map((o) => ({ id: o.cid, name: o.party }))]
    return { ...alertsOf({ ...d, bookings: linkNames(d.bookings, ids) }, x.c, x.floor, x.over), floor: x.floor, limits: x.c.terms.filter((t) => t.limit !== null).length, today: d.today }
  }, [d, x])
  return { a, read }
}
