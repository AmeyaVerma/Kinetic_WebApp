import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { dayWord } from '../../lib/companyFigures'
import { isKineticCompany, isRksCompany } from '../../lib/company'
import { useAuthStore } from '../../store/useAuthStore'
import { Card } from '../ops/ui'
import { plural } from '../ops/format'
import { useIsAdminView } from '../ui/AdminOnlyTag'
import './quick.css'

/**
 * Quick booking (January change 10, SQL 4085): the card and button that open it for Admins, and what staff see of it: which bookings still have details to fill in.
 * No rate is ever in what staff read; the sell typed with the booking is read by Admins only, through its own function.
 */
export interface QuickOpen { id: string; nv: boolean; ref: string; customer: string | null; pol: string | null; pod: string | null; made_at: string; made_by: string | null; missing: string[] }
const on = () => isRksCompany() || isKineticCompany()

/** The black card at the end of the hero in the MD view. */
export function QuickHeroCard() {
  const admin = useIsAdminView()
  return admin && on() ? <Link to="/quick-booking" className="rkc-fig qb-hero" data-testid="quick-card"><span className="qb-new">New</span><span className="qb-big">+ Quick booking</span><span className="qb-new">Party, ports and sell</span></Link> : null
}
/** The same for Siddharth and Seema, as a button beside New booking. */
export function QuickButton() {
  const admin = useIsAdminView()
  return admin && on() ? <Link to="/quick-booking" className="ops-btn no-underline" data-testid="quick-button">Quick booking</Link> : null
}

function useOpen(id: string | null, seen?: unknown) {
  const company = useAuthStore((s) => s.activeCompanyId), [rows, setRows] = useState<{ of: string; rows: QuickOpen[] } | null>(null), of = `${company}:${id ?? ''}`
  useEffect(() => {
    if (!on()) return
    let live = true
    void Promise.resolve(supabase.rpc('quick_bookings_open', { p_id: id })).then(({ data }) => { if (live && Array.isArray(data)) setRows({ of, rows: data as QuickOpen[] }) }, () => undefined)
    return () => { live = false }
  }, [of, id, seen])
  return rows?.of === of ? rows.rows : undefined
}

/** On the booking page, until everything is filled in. `seen` is the booking itself: read again when it changes. */
export function QuickMissing({ id, seen }: { id: string; seen?: unknown }) {
  const one = useOpen(id, seen)?.[0]
  if (!one) return null
  return <p className="bk-note bk-note-warn mt-2" role="status" data-testid="quick-missing"><b>Quick booking{one.made_by ? ` by ${one.made_by}` : ''}, {dayWord(one.made_at.slice(0, 10))}.</b> Still to fill in: {one.missing.join(', ')}.</p>
}

/** Staff Home: the quick bookings with something still to fill in, the oldest first. Nothing is shown while there is none. */
export function QuickOpenCard() {
  const rows = useOpen(null), [all, setAll] = useState(false)
  if (!rows?.length) return null
  return <Card title={<span className="inline-flex items-center gap-2.5">Quick bookings to fill in <span className="rkc-pill rkc-count">{rows.length}</span></span>}>
    <ul className="divide-y divide-border border-t border-border" data-testid="quick-open">
      {(all ? rows : rows.slice(0, 5)).map((r) => <li key={r.id} className="grid grid-cols-1 items-center gap-x-4 gap-y-1 px-5 py-3 sm:grid-cols-[minmax(0,1fr)_auto]">
        <span className="min-w-0"><Link to={r.nv ? `/nvocc/${encodeURIComponent(r.ref)}` : `/freight/${r.id}`} className="text-[14px] font-semibold text-text hover:underline">{r.ref} · {r.customer}</Link>
          <span className="block text-[13px] text-text-muted">{r.pol} to {r.pod}. Made {dayWord(r.made_at.slice(0, 10))}{r.made_by ? ` by ${r.made_by}` : ''}</span><span className="block text-[13px] text-text">Still to fill in: {r.missing.join(', ')}</span></span>
        <Link to={r.nv ? `/nvocc/${encodeURIComponent(r.ref)}` : `/freight/${r.id}`} className="ops-btn no-underline">Fill in</Link>
      </li>)}
    </ul>
    {rows.length > 5 && <p className="px-5 py-3"><button type="button" className="ops-link" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${plural(rows.length, 'booking')}`}</button></p>}
  </Card>
}

/** Rates card, Admins only: the sell typed with the quick booking that is not in the rates yet. */
export function KeptSell({ id, nv }: { id: string; nv?: boolean }) {
  const [q, setQ] = useState<{ ocean: number; incentive: number; made_by: string | null } | null>(null)
  useEffect(() => {
    if (!on()) return
    let live = true
    void Promise.resolve(supabase.rpc('quick_sell', { p_id: id })).then(({ data }) => { if (live) setQ((data as never[] | null)?.[0] ?? null) }, () => undefined)
    return () => { live = false }
  }, [id])
  if (!q) return null
  const n = (x: number) => Number(x).toLocaleString('en-US', { maximumFractionDigits: 2 })
  return <p className="bk-note mb-3" data-testid="kept-sell">Sell from the quick booking: <b>USD {n(Number(q.ocean) + Number(q.incentive))} per TEU</b>{Number(q.incentive) > 0 ? ` (ocean freight ${n(q.ocean)} + incentive ${n(q.incentive)})` : ''}. It goes into the rates by itself once the containers are entered; a 40' counts as two TEUs.{nv ? " With 20' and 40' on one booking, type the sell yourself." : ''}</p>
}
