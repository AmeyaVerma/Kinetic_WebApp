import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { displayContainerNo } from '../../lib/klDomain'
import { useAccess } from '../../lib/access'
import type { NvRepair } from '../../lib/klWork'
import { useCurrentUser } from '../../store/useAuthStore'
import { Card } from '../ops/ui'
import { plural } from '../ops/format'
import { loadDndBoard } from '../../pages/kinetic/klDnd'
import { loadMnrBoard } from '../../pages/kinetic/klMnr'

/** Detention and repairs of Kinetic's own containers that no invoice covers yet, one line per booking, for the to-do line on Invoicing (F165). No amounts. */
export interface ToInvoice { key: string; ref: string | null; customer: string; what: string }
export interface KlToInvoice { detention: ToInvoice[]; repairs: ToInvoice[] }

const boxes = (l: string[]) => (l.length > 3 ? `${l.slice(0, 3).map(displayContainerNo).join(', ')} and ${l.length - 3} more` : l.map(displayContainerNo).join(', '))

/** Repairs waiting for our invoice: from the M&R list for who may open it; Accounts may not, and gets them as on Home (My work today). */
async function repairs(mnr: boolean): Promise<ToInvoice[]> {
  if (mnr) return (await loadMnrBoard()).jobs.filter((j) => j.stage === 'to_recover' && !j.recoveryInvoice).map((j) => ({ key: j.id, ref: j.bookingRef, customer: j.chargeToName ?? '', what: `${j.jobNo}, ${displayContainerNo(j.containerNo)}: ${j.damage}` }))
  const { data } = await supabase.rpc('kl_my_work')
  return ((data as { repairs?: NvRepair[] } | null)?.repairs ?? []).filter((r) => r.stage === 'to_recover').map((r) => ({ key: r.id, ref: r.ref, customer: '', what: `${r.job}, ${displayContainerNo(r.no)}` }))
}

async function read(mnr: boolean): Promise<KlToInvoice> {
  const [d, m, b] = await Promise.all([loadDndBoard(true), repairs(mnr), supabase.from('dnd_billing').select('booking_id, chargeable_days, containers(container_no), bookings(booking_ref, booking_party_name)').eq('status', 'draft').is('invoice_id', null).limit(1000)])
  const by = new Map<string, { ref: string; customer: string; days: number; list: Set<string> }>()
  const add = (id: string, ref: string, customer: string, no: string, days: number) => { const g = by.get(id) ?? { ref, customer, days: 0, list: new Set<string>() }; g.days += days; g.list.add(no); by.set(id, g) }
  // days not on a bill yet, once the clock has stopped; and bills made that stand on no invoice
  for (const r of d.rows) if (r.clockEnd && r.unbilledDays > 0 && !r.waiverPending) add(r.bookingId, r.bookingRef, r.customer ?? '', r.containerNo, r.unbilledDays)
  type Bill = { booking_id: string; chargeable_days: number; containers: { container_no: string } | null; bookings: { booking_ref: string; booking_party_name: string | null } | null }
  for (const r of (b.data as unknown as Bill[] | null) ?? []) add(r.booking_id, r.bookings?.booking_ref ?? '', r.bookings?.booking_party_name ?? '', r.containers?.container_no ?? '', Number(r.chargeable_days))
  return {
    detention: [...by].map(([key, g]) => ({ key, ref: g.ref, customer: g.customer, what: `${plural(g.days, 'chargeable day')}: ${boxes([...g.list])}` })).sort((x, y) => (x.ref ?? '').localeCompare(y.ref ?? '')),
    repairs: m,
  }
}

/** null while loading, when switched off, or when it could not be read. */
export function useKlToInvoice(on: boolean): KlToInvoice | null {
  const [v, setV] = useState<KlToInvoice | null>(null)
  const { can } = useAccess(), admin = useCurrentUser()?.role === 'admin', mnr = admin || can('mnr.jobs.view') || can('mnr.fleet.view')
  useEffect(() => { if (!on) { setV(null); return } let live = true; void read(mnr).then((r) => { if (live) setV(r) }, () => { if (live) setV(null) }); return () => { live = false } }, [on, mnr])
  return v
}

export function KlToInvoiceCard({ title, rows }: { title: string; rows: ToInvoice[] }) {
  return (
    <Card title={title}>
      <div className="rkc-pad"><ul className="rkc-week-list !mt-0">{rows.map((r) => {
        const body = <span className="min-w-0"><span className="rkc-week-title">{r.ref ?? 'No booking'}{r.customer ? ` · ${r.customer}` : ''}</span><span className="rkc-action-sub">{r.what}</span></span>
        return <li key={r.key}><Link to={r.ref ? `/nvocc/${encodeURIComponent(r.ref)}?tab=invoicing` : '/mnr'} className="rkc-week-row" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>{body}</Link></li>
      })}</ul></div>
    </Card>
  )
}
