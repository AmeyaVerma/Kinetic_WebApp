import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Eye } from 'lucide-react'
import { Card } from '../../components/ui/Card'
import { Badge } from '../../components/ui/Badge'
import { supabase } from '../../lib/supabaseClient'
import { DOC_LABEL, UPLOAD_LABEL } from '../../lib/documentTypes'
import { INVOICE_TONE, toneOf } from '../../lib/statusTone'

interface Snapshot {
  account: { kind: 'customer' | 'agent'; name: string | null; login: string | null }
  bookings: { id: string; ref: string; pol: string | null; pod: string | null; vessel: string | null; etd: string | null; eta: string | null; cancelled: boolean }[]
  invoices: { no: string; amount: number; currency: string; status: string; paid: boolean; booking: string | null }[]
  document_requests: { doc: string; status: string; booking: string | null; created: string }[]
  booking_requests: { status: string; pol: string | null; pod: string | null; cargo: string | null; created: string }[]
  bl_drafts: { status: string; booking: string | null; created: string }[]
  uploads: { doc: string; version: number; status: string; file: string; booking: string | null }[]
  messages: { booking: string | null; author: string | null; body: string; created: string }[]
  logins: { at: string; ip: string | null }[]
}

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-GB') : '—')
const TH = 'px-3 py-2 text-left text-[11px] font-medium uppercase tracking-wide text-muted'
const TD = 'px-3 py-2 text-xs'

/**
 * Read-only view of exactly what one customer or agent sees (spec v2: "View
 * as"). The data comes from one server function that applies the portal's own
 * visibility rules and writes an audit row (who viewed which account, and when)
 * before returning anything. Nothing on this screen submits, pays or approves:
 * it renders rows and has no controls.
 */
export function ViewAsPage() {
  const { accountId } = useParams()
  const [snap, setSnap] = useState<Snapshot | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!accountId) return
    let cancelled = false
    void supabase.rpc('view_as_portal', { p_account: accountId }).then(({ data, error: err }) => {
      if (cancelled) return
      if (err) setError(err.message)
      else setSnap(data as Snapshot)
    })
    return () => {
      cancelled = true
    }
  }, [accountId])

  return (
    <div className="space-y-5">
      <Link to="/admin/users" className="inline-flex items-center gap-1.5 text-xs text-link hover:underline">
        <ArrowLeft size={13} /> Users and Roles
      </Link>

      {error && <p className="text-sm text-red-600">{error}</p>}
      {!snap && !error && <p className="text-sm text-muted">Loading…</p>}

      {snap && (
        <>
          <div className="flex items-start gap-3 rounded-card border border-amber-300 bg-amber-50 px-4 py-3 dark:bg-amber-950/20">
            <Eye size={18} className="mt-0.5 shrink-0 text-amber-600" />
            <div>
              <p className="text-sm font-semibold">
                Viewing as {snap.account.name ?? 'this account'} <Badge tone="info" label={snap.account.kind} />
              </p>
              <p className="text-xs text-muted">
                Read-only. This shows what {snap.account.login} sees. Your view was recorded with your name and the time. Nothing here can
                be submitted, paid or approved.
              </p>
            </div>
          </div>

          <Section title="Shipments" empty="No shipments." count={snap.bookings.length}>
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Booking</th>
                  <th className={TH}>POL → POD</th>
                  <th className={TH}>Vessel</th>
                  <th className={TH}>ETD</th>
                  <th className={TH}>ETA</th>
                </tr>
              </thead>
              <tbody>
                {snap.bookings.map((b) => (
                  <tr key={b.id} className="border-b border-line last:border-0">
                    <td className={`${TD} font-mono font-medium`}>
                      {b.ref} {b.cancelled && <Badge tone="danger" label="Cancelled" />}
                    </td>
                    <td className={TD}>
                      {b.pol || '—'} → {b.pod || '—'}
                    </td>
                    <td className={TD}>{b.vessel || '—'}</td>
                    <td className={`${TD} font-mono`}>{day(b.etd)}</td>
                    <td className={`${TD} font-mono`}>{day(b.eta)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>

          {snap.account.kind === 'customer' && (
            <Section title="Invoices they can see (published only)" empty="No published invoices." count={snap.invoices.length}>
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-line">
                    <th className={TH}>Invoice</th>
                    <th className={TH}>Booking</th>
                    <th className={TH}>Amount</th>
                    <th className={TH}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {snap.invoices.map((i) => (
                    <tr key={i.no} className="border-b border-line last:border-0">
                      <td className={`${TD} font-mono`}>{i.no}</td>
                      <td className={`${TD} font-mono`}>{i.booking ?? '—'}</td>
                      <td className={`${TD} font-mono`}>
                        {i.currency === 'USD' ? '$' : '₹'}
                        {Number(i.amount).toLocaleString('en-IN')}
                      </td>
                      <td className={TD}>
                        <Badge tone={toneOf(INVOICE_TONE, i.paid ? 'Paid' : i.status)} label={i.paid ? 'Paid' : i.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          )}

          <Section title="Booking requests" empty="None." count={snap.booking_requests.length}>
            <ul className="space-y-1 px-3 py-2 text-xs">
              {snap.booking_requests.map((r, i) => (
                <li key={i}>
                  <Badge tone="neutral" label={r.status} /> {r.pol ?? '—'} → {r.pod ?? '—'}, {r.cargo ?? '—'} · {day(r.created)}
                </li>
              ))}
            </ul>
          </Section>

          <Section title="Document requests" empty="None." count={snap.document_requests.length}>
            <ul className="space-y-1 px-3 py-2 text-xs">
              {snap.document_requests.map((r, i) => (
                <li key={i}>
                  <Badge tone="neutral" label={r.status} /> {DOC_LABEL[r.doc] ?? r.doc} · {r.booking ?? '—'} · {day(r.created)}
                </li>
              ))}
            </ul>
          </Section>

          <Section title="BL drafts" empty="None." count={snap.bl_drafts.length}>
            <ul className="space-y-1 px-3 py-2 text-xs">
              {snap.bl_drafts.map((r, i) => (
                <li key={i}>
                  <Badge tone="neutral" label={r.status} /> {r.booking ?? '—'} · {day(r.created)}
                </li>
              ))}
            </ul>
          </Section>

          <Section title="Documents they sent" empty="None." count={snap.uploads.length}>
            <ul className="space-y-1 px-3 py-2 text-xs">
              {snap.uploads.map((u, i) => (
                <li key={i}>
                  <Badge tone="neutral" label={u.status} /> {UPLOAD_LABEL[u.doc] ?? u.doc} v{u.version} · {u.file} · {u.booking ?? '—'}
                </li>
              ))}
            </ul>
          </Section>

          <Section title="Messages they can see (internal notes are never shown)" empty="None." count={snap.messages.length}>
            <ul className="space-y-1.5 px-3 py-2 text-xs">
              {snap.messages.map((m, i) => (
                <li key={i}>
                  <span className="font-mono">{m.booking}</span> · <span className="font-medium">{m.author}</span> · {day(m.created)}: {m.body}
                </li>
              ))}
            </ul>
          </Section>

          <Section title="Recent sign-ins" empty="None recorded." count={snap.logins.length}>
            <ul className="space-y-1 px-3 py-2 text-xs">
              {snap.logins.map((l, i) => (
                <li key={i} className="font-mono">
                  {new Date(l.at).toLocaleString('en-GB')} · {l.ip ?? '—'}
                </li>
              ))}
            </ul>
          </Section>
        </>
      )}
    </div>
  )
}

function Section({
  title,
  count,
  empty,
  children,
}: {
  title: string
  count: number
  empty: string
  children: React.ReactNode
}) {
  return (
    <Card className="overflow-hidden">
      <h3 className="border-b border-line px-4 py-2.5 text-sm font-semibold">
        {title} <span className="font-normal text-muted">({count})</span>
      </h3>
      <div className="overflow-x-auto">{count === 0 ? <p className="px-4 py-4 text-xs text-muted">{empty}</p> : children}</div>
    </Card>
  )
}
