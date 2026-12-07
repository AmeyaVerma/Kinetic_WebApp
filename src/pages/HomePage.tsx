import { useEffect, useMemo, useState } from 'react'
import { useApprovalsForMe } from '../lib/useApprovalCount'
import { KINETIC_ONLY_PATHS, useCompanyKind } from '../lib/company'
import { Link } from 'react-router-dom'
import { Card } from '../components/ui/Card'
import { supabase } from '../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../store/useAuthStore'
import { ROLE_LABELS } from '../lib/rbac'
import type { Role } from '../lib/types'
import { RksHome } from '../components/home/RksHome'

/**
 * A home per role (REQ-051): the handful of numbers that role starts the day
 * with, each one a count of rows you can open. Every tile is a head count of a
 * real table or view, under the person's own row-level security.
 */

interface Tile {
  label: string
  to: string
  /** table or view, and the filters that make the count */
  table: string
  where?: (q: Q) => Q
  tone?: 'warn'
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Q = any

const eqNot = (q: Q, c: string, vals: string) => q.not(c, 'in', vals)

const TILES: Record<string, Tile[]> = {
  ops: [
    { label: 'Cut-offs in the next 3 days', to: '/tracker', table: 'tracker_view', where: (q) => q.eq('kind', 'booking').eq('flag_cutoff', true).eq('is_test', false) },
    { label: 'Free days ending in 3 days', to: '/tracker', table: 'tracker_view', where: (q) => q.eq('kind', 'booking').eq('flag_free_days', true).eq('is_test', false) },
    { label: 'Bookings in progress', to: '/tracker', table: 'tracker_view', where: (q) => eqNot(q.eq('kind', 'booking').eq('is_test', false), 'stage', '(Closed,Cancelled,Void)') },
    { label: 'Approvals waiting', to: '/approvals', table: 'approvals', where: (q) => q.eq('status', 'Pending'), tone: 'warn' },
  ],
  finance: [
    { label: 'Invoice records unpaid', to: '/accounts', table: 'invoices', where: (q) => q.is('paid_at', null).neq('status', 'Cancelled') },
    { label: 'Vendor bills unpaid', to: '/reports', table: 'vendor_bills', where: (q) => q.in('status', ['Matched', 'Variance']) },
    { label: 'Payments waiting for approval', to: '/approvals', table: 'approvals', where: (q) => q.eq('status', 'Pending').eq('entity_type', 'mark_as_paid'), tone: 'warn' },
    { label: 'Vendor bills over tolerance', to: '/approvals', table: 'vendor_bills', where: (q) => q.eq('status', 'Variance'), tone: 'warn' },
  ],
  sales: [
    { label: 'Draft quotations', to: '/freight/quotations', table: 'quotations', where: (q) => q.eq('status', 'Draft') },
    { label: 'Quotations sent', to: '/freight/quotations', table: 'quotations', where: (q) => q.eq('status', 'Sent') },
    { label: 'Booking requests waiting', to: '/requests', table: 'booking_requests', where: (q) => q.eq('status', 'Submitted'), tone: 'warn' },
    { label: 'Bookings in progress', to: '/tracker', table: 'tracker_view', where: (q) => eqNot(q.eq('kind', 'booking').eq('is_test', false), 'stage', '(Closed,Cancelled,Void)') },
  ],
  mnr: [
    { label: 'Containers in the fleet', to: '/mnr', table: 'containers' },
    { label: 'Open repair jobs', to: '/mnr', table: 'mnr_jobs', where: (q) => q.neq('stage', 'Closed') },
    { label: 'Approvals waiting', to: '/approvals', table: 'approvals', where: (q) => q.eq('status', 'Pending'), tone: 'warn' },
  ],
  documentation: [
    { label: 'BL drafts awaiting', to: '/nvocc', table: 'bls', where: (q) => q.eq('status', 'Draft') },
    { label: 'Document requests waiting', to: '/requests', table: 'document_requests', where: (q) => q.eq('status', 'Submitted'), tone: 'warn' },
    { label: 'Customer uploads to review', to: '/nvocc', table: 'customer_uploads', where: (q) => q.eq('status', 'Submitted') },
  ],
  admin: [
    { label: 'Approvals waiting', to: '/approvals', table: 'approvals', where: (q) => q.eq('status', 'Pending'), tone: 'warn' },
    { label: 'Waiting over 3 days', to: '/approvals', table: 'approvals', where: (q) => q.eq('status', 'Pending').lt('requested_at', new Date(Date.now() - 3 * 86_400_000).toISOString()), tone: 'warn' },
    { label: 'Cut-offs in the next 3 days', to: '/tracker', table: 'tracker_view', where: (q) => q.eq('kind', 'booking').eq('flag_cutoff', true).eq('is_test', false) },
  ],
  management: [
    { label: 'Bookings in progress', to: '/tracker', table: 'tracker_view', where: (q) => eqNot(q.eq('kind', 'booking').eq('is_test', false), 'stage', '(Closed,Cancelled,Void)') },
    { label: 'Shipments in progress', to: '/tracker', table: 'tracker_view', where: (q) => eqNot(q.eq('kind', 'ff').eq('is_test', false), 'stage', '(Closed,Cancelled)') },
    { label: 'Invoice records unpaid', to: '/reports', table: 'invoices', where: (q) => q.is('paid_at', null).neq('status', 'Cancelled') },
    { label: 'Approvals waiting', to: '/approvals', table: 'approvals', where: (q) => q.eq('status', 'Pending') },
  ],
}

/** RKS has its own Home (counts only, no money); Kinetic keeps the role tiles below, unchanged. */
export function HomePage() {
  return useCompanyKind() === 'rks' ? <RksHome /> : <KineticHome />
}

function KineticHome() {
  const user = useCurrentUser()
  const viewAs = useAuthStore((s) => s.viewAsRole)
  const company = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId))
  const role = (viewAs ?? user?.role ?? 'ops') as Role
  const kind = useCompanyKind()
  // RKS has no carrier/container/agent modules, so tiles that open them are left out there.
  const tiles = useMemo(
    () => (TILES[role] ?? TILES.management).filter((t) => kind !== 'rks' || !KINETIC_ONLY_PATHS.includes(t.to)),
    [role, kind],
  )
  const [dbCounts, setCounts] = useState<Record<string, number | null>>({})
  // K8: the approvals tiles use the one shared count (what this person may decide), the same as the sidebar badge and the bell.
  const forMe = useApprovalsForMe()
  const counts = useMemo((): Record<string, number | null> => ({
    ...dbCounts,
    'Approvals waiting': forMe.length,
    'Waiting over 3 days': forMe.filter((a) => Date.now() - new Date(a.requestedAt).getTime() > 3 * 86_400_000).length,
  }), [dbCounts, forMe])

  useEffect(() => {
    let live = true
    void (async () => {
      const out: Record<string, number | null> = {}
      await Promise.all(
        tiles.map(async (t) => {
          let q = supabase.from(t.table).select('*', { count: 'exact', head: true })
          if (t.where) q = t.where(q)
          const { count, error } = await q
          out[t.label] = error ? null : (count ?? 0)
        }),
      )
      if (live) setCounts(out)
    })()
    return () => {
      live = false
    }
  }, [tiles])

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold">Home</h1>
        <p className="mt-1 text-sm text-muted">
          {company?.name ?? ''} · {ROLE_LABELS[role]}. Each number is a list you can open.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {tiles.map((t) => (
          <Link key={t.label} to={t.to}>
            <Card className="h-full p-5 transition hover:border-primary">
              <p className="text-xs uppercase tracking-wide text-muted">{t.label}</p>
              <p className={`mt-2 font-display text-3xl font-bold ${t.tone === 'warn' && (counts[t.label] ?? 0) > 0 ? 'text-accent-orange' : 'text-heading'}`}>
                {counts[t.label] === undefined ? '…' : counts[t.label] === null ? '—' : counts[t.label]}
              </p>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  )
}
