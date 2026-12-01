import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Card } from '../ui/Card'
import { supabase } from '../../lib/supabaseClient'
import type { Role } from '../../lib/types'

/**
 * E1.15: role dashboards on the RKS Home: Operations, Finance, Management, Sales. Counts only (no amount, rate or margin), each one a head count of a real table
 * under the person's own row-level security, so a role that cannot read a table sees a dash, never a wrong number. Each tile opens the list it counts.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Q = any
interface Tile { label: string; to: string; table: string; where?: (q: Q, uid: string) => Q; warn?: boolean }

const today = () => new Date().toISOString().slice(0, 10)
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString()
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
const openBooking = (q: Q) => q.eq('is_test', false).is('deleted_at', null).eq('lc_closed', false)

export const DASHBOARDS: Record<string, { title: string; tiles: Tile[] }> = {
  operations: {
    title: 'Operations',
    tiles: [
      { label: 'Open bookings', to: '/freight', table: 'ff_shipments', where: openBooking },
      { label: 'Not updated for 7 days', to: '/freight', table: 'ff_shipments', where: (q) => openBooking(q).lt('lc_last_at', daysAgo(7)), warn: true },
      { label: 'My open tasks', to: '/work', table: 'work_items', where: (q, uid) => q.eq('status', 'Open').eq('assignee', uid) },
      { label: 'My tasks overdue', to: '/work', table: 'work_items', where: (q, uid) => q.eq('status', 'Open').eq('assignee', uid).lt('due_at', new Date().toISOString()), warn: true },
    ],
  },
  finance: {
    title: 'Finance',
    tiles: [
      { label: 'Tax invoices unpaid', to: '/accounts', table: 'invoices', where: (q) => q.eq('doc_kind', 'Tax Invoice').is('paid_at', null).is('deleted_at', null).neq('status', 'Cancelled') },
      { label: 'Tax invoices overdue', to: '/accounts', table: 'invoices', where: (q) => q.eq('doc_kind', 'Tax Invoice').is('paid_at', null).is('deleted_at', null).neq('status', 'Cancelled').lt('due_date', today()), warn: true },
      { label: 'Vendor bills to pay', to: '/accounts', table: 'vendor_bills', where: (q) => q.in('status', ['Matched', 'Variance']) },
      { label: 'Payments waiting for approval', to: '/approvals', table: 'approvals', where: (q) => q.eq('status', 'Pending').eq('entity_type', 'mark_as_paid'), warn: true },
    ],
  },
  management: {
    title: 'Management',
    tiles: [
      { label: 'Open bookings', to: '/freight', table: 'ff_shipments', where: openBooking },
      { label: 'Closed in the last 30 days', to: '/freight', table: 'ff_shipments', where: (q) => q.eq('is_test', false).is('deleted_at', null).eq('lc_closed', true).gte('lc_last_at', daysAgo(30)) },
      { label: 'Approvals waiting over 3 days', to: '/approvals', table: 'approvals', where: (q) => q.eq('status', 'Pending').lt('requested_at', daysAgo(3)), warn: true },
      { label: 'Tax invoices overdue', to: '/accounts', table: 'invoices', where: (q) => q.eq('doc_kind', 'Tax Invoice').is('paid_at', null).is('deleted_at', null).neq('status', 'Cancelled').lt('due_date', today()), warn: true },
    ],
  },
  sales: {
    title: 'Sales',
    tiles: [
      { label: 'Draft quotes', to: '/freight/quotations', table: 'quotations', where: (q) => q.eq('status', 'Draft') },
      { label: 'Quotes sent', to: '/freight/quotations', table: 'quotations', where: (q) => q.eq('status', 'Sent') },
      { label: 'Quotes expiring in 3 days', to: '/freight/quotations', table: 'quotations', where: (q) => q.eq('status', 'Sent').gte('valid_until', today()).lte('valid_until', inDays(3)), warn: true },
      { label: 'Booking requests waiting', to: '/requests', table: 'booking_requests', where: (q) => q.eq('status', 'Submitted'), warn: true },
    ],
  },
}

/** Which dashboard a role sees. Documentation works like Operations; Admin sees Management. Others (mnr, hr) see none. */
export const dashboardFor = (role: Role | string): string | null =>
  role === 'ops' || role === 'documentation' ? 'operations' : role === 'finance' ? 'finance' : role === 'sales' ? 'sales' : role === 'management' || role === 'admin' ? 'management' : null

export function RoleDashboard({ role, userId }: { role: Role | string; userId: string }) {
  const key = dashboardFor(role)
  const [counts, setCounts] = useState<Record<string, number | null>>({})
  useEffect(() => {
    if (!key) return
    let live = true
    void (async () => {
      const out: Record<string, number | null> = {}
      await Promise.all(DASHBOARDS[key].tiles.map(async (t) => {
        let q = supabase.from(t.table).select('*', { count: 'exact', head: true })
        if (t.where) q = t.where(q, userId)
        const { count, error } = await q
        out[t.label] = error ? null : (count ?? 0)
      }))
      if (live) setCounts(out)
    })()
    return () => { live = false }
  }, [key, userId])
  if (!key) return null
  const d = DASHBOARDS[key]
  return (
    <section data-testid="role-dashboard" aria-label={`${d.title} dashboard`}>
      <h2 className="mb-2 text-sm font-semibold text-heading">{d.title} dashboard</h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {d.tiles.map((t) => (
          <Link key={t.label} to={t.to}>
            <Card className="h-full p-4 transition hover:border-primary">
              <p className="text-[11px] uppercase tracking-wide text-muted">{t.label}</p>
              <p className={`mt-1.5 font-display text-2xl font-bold ${t.warn && (counts[t.label] ?? 0) > 0 ? 'text-accent-orange' : 'text-heading'}`}>
                {counts[t.label] === undefined ? '…' : counts[t.label] === null ? '—' : counts[t.label]}
              </p>
            </Card>
          </Link>
        ))}
      </div>
    </section>
  )
}
