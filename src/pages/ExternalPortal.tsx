import { useEffect, useMemo, useState } from 'react'
import { Ship, LogOut, Lock, FileText, Receipt, Boxes, AlertTriangle } from 'lucide-react'
import { Card } from '../components/ui/Card'
import { PortalUsers } from '../components/portal/PortalUsers'
import { AmendmentRequest } from '../components/portal/AmendmentRequest'
import { Tabs } from '../components/ui/Tabs'
import { StatusChip } from '../components/ui/StatusChip'
import { ProgressBar } from '../components/ui/ProgressBar'
import { Badge } from '../components/ui/Badge'
import { PortalRequests } from '../components/portal/PortalRequests'
import { useAuthStore } from '../store/useAuthStore'
import { fetchDownloadUrl, startDownload } from '../lib/portalDownload'
import { BookingMessages } from '../components/booking/BookingMessages'
import { CustomerUploads } from '../components/portal/CustomerUploads'
import { PortalTermsGate } from '../components/portal/PortalTermsGate'
import { HblDraftApprovals } from '../components/portal/HblDraftApprovals'
import { listPortalHblDrafts } from '../lib/hblDraftReview'
import { useUiStore } from '../store/useUiStore'
import { cyclePct, deriveStatus, toChipStatus, milestoneDefs } from '../lib/milestones'
import { ROLE_LABELS } from '../lib/rbac'
import {
  loadPortalIdentity,
  loadPortalData,
  offersStatement,
  type PortalIdentity,
  type PortalBooking,
  type PortalMilestone,
  type PortalDocument,
  type PortalInvoice,
} from '../lib/portal'
import type { AppUser } from '../store/useAuthStore'
import { Loading } from '../components/ui/Loading'
import { KlPortal } from './kinetic/portal/KlPortal'
import { loadPortalMe, type PortalMe } from './kinetic/portal/klPortal'
import { hostCompanyKind } from '../lib/hostCompany'
import { applyPortalTab, pageWithoutHome, portalHostAllowed, PORTAL_SITES, type LoginCheck } from '../lib/portalHost'
import { RksPortal } from './rks/portal/RksPortal'
import { FirstPassword } from './rks/portal/FirstPassword'
import { supabase } from '../lib/supabaseClient'
import { roleCan } from '../lib/portalRoles'
import { loadRksHome, type RksHome } from './rks/portal/rksPortal'

const TH = 'px-3 py-3 text-left text-[11px] font-medium uppercase tracking-wide text-muted'
const TD = 'px-3 py-3 text-xs text-body'
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-GB') : '—')
const inr = (n: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(n)

/**
 * The portal a customer or agent sees — a different building, not a
 * narrower door into this one.
 *
 * Everything here is read through row-level security: the queries ask for
 * all bookings and the database returns only this account's. That is the
 * point. The previous version filtered a list held in browser memory by
 * matching a name, which meant the isolation was a rendering decision and
 * the data was seeded. Both are now the database's job.
 */
export function ExternalPortal({ user }: { user: AppUser }) {
  // A Kinetic agent gets the agent portal (SQL 1010); a Kinetic customer the same portal as RKS customers, in green (docs/KINETIC_PORTAL_RULES.md).
  // For RKS and Fedrex accounts kl_portal_me refuses.
  const [kl, setKl] = useState<{ me: PortalMe | null; rks: RksHome | null } | null>(null)
  const [first, setFirst] = useState<boolean | null>(null) // signed in with the password we gave (SQL 3803)
  const [failed, setFailed] = useState(false)
  const [closed, setClosed] = useState(false)
  const [tries, setTries] = useState(0)
  const ask = () => void supabase.rpc('portal_must_change_password').then(({ data, error }) => {
    if (error && error.code !== 'PGRST202' && error.code !== '42883') return setFailed(true) // not "no": the wrong page would open. A database without 3803 has no such call.
    setFailed(false); setClosed(false); setFirst(data === true); setTries((n) => n + 1)
  })
  useEffect(ask, [])
  // Pack 2.1: the tab shows the company of the address and its icon ("Kinetic Line · Agent portal").
  useEffect(() => { applyPortalTab(hostCompanyKind(), user.role === 'agent' ? 'agent' : 'customer') }, [user.role])
  useEffect(() => {
    if (first !== false) return
    let cancelled = false
    // No home: who may still get the old page is decided in pageWithoutHome (never a customer of RKS or Kinetic).
    void loadPortalMe().then(async (r) => {
      const me = r.me?.kind === 'agent' ? r.me : null
      const got = me ? { home: null, failed: false } : await loadRksHome().then((home) => ({ home, failed: false }), () => ({ home: null, failed: true }))
      const page = me || got.home ? null : pageWithoutHome(got.failed || !!r.me, await loginAt('rks'), await loginAt('kinetic'), user.role === 'customer' ? hostCompanyKind() : null)
      if (cancelled) return
      if (page === 'retry') setFailed(true)
      else if (page === 'closed') setClosed(true)
      else setKl({ me, rks: got.home })
    })
    return () => { cancelled = true }
  }, [first, tries, user.role])
  if (failed) return <NoPortal onRetry={ask}>The portal did not open. Check your connection.</NoPortal>
  if (closed) return <NoPortal onRetry={ask}>This login does not open a portal here at the moment. Please write to us.</NoPortal>
  if (first) return <FirstPassword onDone={() => setFirst(false)} />
  if (!kl) return <Loading />
  // Features 19 Dec, section 4: a company's customer and agent logins work on its own address only.
  if (kl.me) return portalHostAllowed('kinetic', window.location.hostname) ? <KlPortal user={user} me={kl.me} /> : <WrongAddress company="kinetic" agent />
  const code = kl.rks?.companyCode
  if ((code === 'rks' || code === 'kinetic') && !portalHostAllowed(code, window.location.hostname)) return <WrongAddress company={code} />
  if (kl.rks) return <RksPortal user={user} home={kl.rks} />
  return <LegacyPortal user={user} />
}

/** Has this person a login at the company, and which kind (SQL 1200)? */
async function loginAt(company: 'rks' | 'kinetic'): Promise<LoginCheck | 'unavailable'> {
  const { data, error } = await supabase.rpc('portal_login_check', { p_company: company })
  return error ? 'unavailable' : ((data as LoginCheck) ?? null)
}

/** Nothing to show, said plainly: no company name, because we may not know it. */
function NoPortal({ onRetry, children }: { onRetry: () => void; children: string }) {
  const { signOut } = useAuthStore()
  return (
    <div className="p-8 text-center text-sm" role="alert" data-testid="no-portal">
      <p>{children}</p>
      <p className="mt-3 flex justify-center gap-4">
        <button type="button" className="font-medium text-link hover:underline" onClick={onRetry}>Try again</button>
        <button type="button" className="font-medium text-link hover:underline" onClick={() => void signOut()}>Sign out</button>
      </p>
    </div>
  )
}

/** A company's customer or agent login opened on another address: point to the right one, show no data. */
function WrongAddress({ company, agent = false }: { company: 'rks' | 'kinetic'; agent?: boolean }) {
  const { signOut } = useAuthStore()
  const site = PORTAL_SITES[company]
  const url = `https://${site.host}${agent ? '/agent/login' : ''}`
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F3F5F9] px-4">
      <div className="w-full max-w-[420px] rounded-[12px] bg-white p-6 text-center shadow-sm">
        <h1 className="text-[18px] font-semibold text-[#0F1B2D]">Your {site.name} portal has its own address</h1>
        <p className="mt-2 text-[13px] text-[#475569]">Sign in at <span className="font-mono">{site.host}</span> to see your {agent ? 'bookings' : 'shipments and invoices'}.</p>
        <div className="mt-5 flex flex-col gap-2">
          <a href={url} className="rounded-[6px] px-4 py-2 text-[13px] font-semibold text-white" style={{ background: site.colour }}>Open {site.host}</a>
          <button type="button" onClick={() => void signOut()} className="rounded-[6px] border border-[#E2E8F0] px-4 py-2 text-[13px]">Sign out here</button>
        </div>
      </div>
    </div>
  )
}

function LegacyPortal({ user }: { user: AppUser }) {
  const { signOut } = useAuthStore()
  const { theme, setTheme } = useUiStore()

  const [tab, setTab] = useState('shipments')
  const [identity, setIdentity] = useState<PortalIdentity | null>(null)
  const [bookings, setBookings] = useState<PortalBooking[]>([])
  const [milestones, setMilestones] = useState<PortalMilestone[]>([])
  const [documents, setDocuments] = useState<PortalDocument[]>([])
  const [invoices, setInvoices] = useState<PortalInvoice[]>([])
  const [loading, setLoading] = useState(true)
  const [fileError, setFileError] = useState<string | null>(null)
  const [msgBooking, setMsgBooking] = useState('')
  // W3: HBL drafts waiting for this customer's approval (RKS, migration 0650); the tab shows once there is any draft
  const [hblDrafts, setHblDrafts] = useState<{ total: number; waiting: number }>({ total: 0, waiting: 0 })

  const openInvoiceFile = async (id: string, kind: 'invoice' | 'receipt') => {
    setFileError(null)
    try {
      startDownload(await fetchDownloadUrl({ invoice_id: id, kind }))
    } catch (e) {
      setFileError(e instanceof Error ? e.message : 'Could not open the file.')
    }
  }

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const who = await loadPortalIdentity()
      const data = await loadPortalData()
      if (cancelled) return
      setIdentity(who)
      setBookings(data.bookings)
      setMilestones(data.milestones)
      setDocuments(data.documents)
      setInvoices(data.invoices)
      setLoading(false)
      if (who?.kind === 'customer') {
        const drafts = await listPortalHblDrafts()
        if (!cancelled && drafts) setHblDrafts({ total: drafts.length, waiting: drafts.filter((d) => d.status === 'Waiting').length })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const refOf = useMemo(() => {
    const map = new Map<string, string>()
    for (const b of bookings) map.set(b.id, b.bookingRef)
    return map
  }, [bookings])

  // Never summed across currencies: a dollar invoice and a rupee invoice are
  // two balances, not one.
  const outstanding = useMemo(() => {
    const by = new Map<string, number>()
    for (const i of invoices) {
      if (i.status === 'Paid' || i.status === 'Cancelled') continue
      by.set(i.currency, (by.get(i.currency) ?? 0) + i.amount)
    }
    return [...by.entries()]
  }, [invoices])

  return (
    <div className="min-h-screen bg-bg">
      {identity && <PortalTermsGate company={identity.company === 'rks' || identity.company === 'fedrex' ? identity.company : 'kinetic'} />}
      <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-line bg-surface/80 px-4 backdrop-blur-md lg:px-8">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Ship size={19} strokeWidth={2.2} />
          </div>
          <div className="leading-tight">
            <p className="font-display text-sm font-bold tracking-wide text-heading">{identity?.company === 'kinetic' ? 'KINETIC LINE' : identity?.company === 'rks' ? 'RKS GLOBAL LOGISTICS' : identity?.company ? identity.company.toUpperCase() : ' '}</p>
            <p className="text-[10px] font-medium tracking-[0.12em] text-muted">
              {ROLE_LABELS[user.role].toUpperCase()} PORTAL
            </p>
          </div>
        </div>
        <div className="ml-auto flex items-center gap-3">
          <div className="flex rounded-badge border border-line bg-surface p-1">
            {(['light', 'dark'] as const).map((t) => (
              <button
                key={t}
                onClick={() => setTheme(t)}
                className={`rounded-badge px-2.5 py-1 text-[11px] font-medium capitalize ${
                  theme === t ? 'bg-primary text-white' : 'text-body hover:bg-surface-2'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
          <div className="hidden text-right leading-tight sm:block">
            <p className="text-[13px] font-semibold text-heading">{user.name}</p>
            <p className="text-[11px] text-muted">{identity?.partyName ?? user.email}</p>
          </div>
          <button
            onClick={signOut}
            className="flex items-center gap-1.5 rounded-btn border border-line bg-surface px-3 py-1.5 text-xs font-medium text-body hover:bg-surface-2"
          >
            <LogOut size={14} /> Sign out
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-content px-4 py-8 lg:px-8">
        {!loading && !identity ? (
          <NotLinked />
        ) : (
          <>
            <div>
              <h1 className="text-2xl font-bold">
                {identity?.kind === 'agent' ? 'Shipments you handle' : 'My shipments'}
              </h1>
              <p className="mt-1 flex items-center gap-1.5 text-sm text-muted">
                <Lock size={13} />
                {identity
                  ? `Scoped to ${identity.partyName} by the database, not by this page.`
                  : 'Loading your account…'}
              </p>
            </div>

            <div className="mt-5">
              <Tabs
                tabs={[
                  { key: 'shipments', label: 'Shipments', badge: bookings.length },
                  { key: 'documents', label: 'Documents', badge: documents.length },
                  ...(identity?.kind === 'customer' && hblDrafts.total > 0 ? [{ key: 'hbl', label: 'HBL drafts', badge: hblDrafts.waiting }] : []),
                  { key: 'requests', label: 'Requests' },
                  { key: 'uploads', label: 'Uploads' },
                  { key: 'messages', label: 'Messages' },
                  ...(identity?.portalRole === 'Admin' ? [{ key: 'users', label: 'Users' }] : []),
                  // this older page stands in when the portal's own page cannot be read; RKS customers see no statement (owner, 26 Dec)
                  ...(offersStatement(identity)
                    ? [{ key: 'soa', label: 'Statement of account', badge: invoices.length }]
                    : []),
                ]}
                active={tab}
                onChange={setTab}
              />
            </div>

            {tab === 'shipments' && (
              <>
              {/* Phones: one card per shipment, nothing to scroll sideways (REQ-049) */}
              <div className="mt-5 space-y-3 sm:hidden">
                {bookings.map((b) => {
                  const mine = milestones.filter((m) => m.bookingId === b.id).map((m) => ({ bookingId: b.id, key: m.key, completedAt: m.completedAt, completedBy: null }))
                  const status = deriveStatus(b.direction, mine, b.cancelled)
                  const pct = cyclePct(b.direction, mine)
                  return (
                    <Card key={b.id} className="space-y-2 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-sm font-semibold text-link">{b.bookingRef}</span>
                        <StatusChip status={toChipStatus(status)} />
                      </div>
                      <p className="text-xs text-body">{b.pol || '—'} → {b.pod || '—'}</p>
                      <p className="text-xs text-muted">{b.vesselName || '—'} / {b.voyageNo || '—'}</p>
                      <p className="font-mono text-xs text-muted">ETD {day(b.etd)} · ETA {day(b.eta)}</p>
                      <div className="flex items-center gap-2">
                        <ProgressBar pct={pct} color="#10B981" />
                        <span className="w-8 font-mono text-[11px] text-muted">{pct}%</span>
                      </div>
                    </Card>
                  )
                })}
                {!loading && bookings.length === 0 && <p className="py-8 text-center text-sm text-muted">No shipments under your account yet.</p>}
                {loading && <Loading />}
              </div>
              <Card className="mt-5 hidden overflow-hidden sm:block">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-line">
                        <th className={TH}>Booking ref</th>
                        <th className={TH}>POL → POD</th>
                        <th className={TH}>Vessel / voyage</th>
                        <th className={TH}>ETD</th>
                        <th className={TH}>ETA</th>
                        <th className={TH}>Progress</th>
                        <th className={TH}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bookings.map((b) => {
                        // deriveStatus and cyclePct only read key and
                        // completedAt. Who marked it is staff information and
                        // is deliberately not queried for the portal.
                        const mine = milestones
                          .filter((m) => m.bookingId === b.id)
                          .map((m) => ({
                            bookingId: b.id,
                            key: m.key,
                            completedAt: m.completedAt,
                            completedBy: null,
                          }))
                        const status = deriveStatus(b.direction, mine, b.cancelled)
                        const pct = cyclePct(b.direction, mine)
                        return (
                          <tr key={b.id} className="border-b border-line last:border-0">
                            <td className={`${TD} font-mono font-medium text-link`}>{b.bookingRef}</td>
                            <td className={TD}>
                              {b.pol || '—'} → {b.pod || '—'}
                            </td>
                            <td className={TD}>
                              {b.vesselName || '—'} / {b.voyageNo || '—'}
                            </td>
                            <td className={`${TD} font-mono`}>{day(b.etd)}</td>
                            <td className={`${TD} font-mono`}>{day(b.eta)}</td>
                            <td className="w-36 px-3 py-3">
                              <div className="flex items-center gap-2">
                                <ProgressBar pct={pct} color="#10B981" />
                                <span className="w-8 font-mono text-[11px] text-muted">{pct}%</span>
                              </div>
                            </td>
                            <td className="px-3 py-3">
                              <StatusChip status={toChipStatus(status)} />
                            </td>
                          </tr>
                        )
                      })}
                      {!loading && bookings.length === 0 && (
                        <tr>
                          <td colSpan={7} className="px-5 py-10 text-center text-sm text-muted">
                            No shipments under your account yet.
                          </td>
                        </tr>
                      )}
                      {loading && (
                        <tr>
                          <td colSpan={7} className="px-5 py-10 text-center text-sm text-muted">
                            <Loading rows={2} />
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </Card>
              </>
            )}

            {tab === 'shipments' && bookings.length > 0 && (
              <Tracking bookings={bookings} milestones={milestones} />
            )}

            {tab === 'documents' && (
              <>
              <div className="mt-5 space-y-3 sm:hidden">
                {documents.map((d) => (
                  <Card key={d.id} className="space-y-1 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-medium text-heading">{d.docType}</p>
                      <Badge tone={d.status === 'uploaded' ? 'success' : 'neutral'} label={d.status} />
                    </div>
                    <p className="font-mono text-xs text-muted">{refOf.get(d.bookingId) ?? '—'} · {day(d.uploadedAt)}</p>
                  </Card>
                ))}
                {documents.length === 0 && <p className="py-8 text-center text-sm text-muted">No documents have been shared with you yet.</p>}
              </div>
              <Card className="mt-5 hidden overflow-hidden sm:block">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-line">
                        <th className={TH}>Booking</th>
                        <th className={TH}>Document</th>
                        <th className={TH}>Status</th>
                        <th className={TH}>Uploaded</th>
                      </tr>
                    </thead>
                    <tbody>
                      {documents.map((d) => (
                        <tr key={d.id} className="border-b border-line last:border-0">
                          <td className={`${TD} font-mono`}>{refOf.get(d.bookingId) ?? '—'}</td>
                          <td className={`${TD} font-medium`}>{d.docType}</td>
                          <td className={TD}>
                            <Badge tone={d.status === 'uploaded' ? 'success' : 'neutral'} label={d.status} />
                          </td>
                          <td className={`${TD} font-mono`}>{day(d.uploadedAt)}</td>
                        </tr>
                      ))}
                      {documents.length === 0 && (
                        <tr>
                          <td colSpan={4} className="px-5 py-10 text-center text-sm text-muted">
                            No documents have been shared with you yet.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <p className="border-t border-line px-5 py-3 text-xs text-muted">
                  Downloading a file is not wired up yet — the storage bucket has its own
                  access rules and they have not been extended to portal accounts, so a link
                  here would fail rather than hand you the document.
                </p>
              </Card>
              </>
            )}

            {tab === 'hbl' && identity?.kind === 'customer' && <div className="mt-5"><HblDraftApprovals onCount={(waiting) => setHblDrafts((c) => ({ ...c, waiting }))} /></div>}

            {tab === 'uploads' && <CustomerUploads userId={user.id} bookings={bookings} />}

            {tab === 'messages' && (
              <Card className="mt-5 space-y-3 p-5">
                <label className="block text-xs text-muted">
                  Shipment
                  <select
                    className="mt-1 w-full rounded-input border border-line bg-surface px-3 py-2 text-sm"
                    value={msgBooking}
                    onChange={(e) => setMsgBooking(e.target.value)}
                  >
                    <option value="">Choose a shipment…</option>
                    {bookings.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.bookingRef} · {b.pol || '—'} → {b.pod || '—'}
                      </option>
                    ))}
                  </select>
                </label>
                {msgBooking && <BookingMessages key={msgBooking} bookingDbId={msgBooking} staff={false} />}
              </Card>
            )}

            {tab === 'requests' && identity && (
              <>
                {!roleCan(identity.portalRole, 'operations') && (
                  <p className="mt-5 rounded-btn border border-line bg-surface-2/60 p-3 text-xs text-muted">Your login cannot send booking requests. Ask your company Admin for Operations access.</p>
                )}
                <PortalRequests userId={user.id} identity={identity} bookings={bookings} />
                {bookings.length > 0 && roleCan(identity.portalRole, 'operations') && <div className="mt-5"><AmendmentRequest bookings={bookings} /></div>}
              </>
            )}
            {tab === 'users' && identity && <PortalUsers identity={identity} userId={user.id} />}

            {tab === 'soa' && (
              <div className="mt-5 space-y-4">
                {fileError && <p className="text-sm text-red-600">{fileError}</p>}
                <Card className="p-5">
                  <p className="text-xs uppercase tracking-wide text-muted">Outstanding</p>
                  <p className="mt-1 font-display text-2xl font-bold text-primary">
                    {outstanding.length === 0
                      ? 'Nothing'
                      : outstanding.map(([c, n]) => `${c === 'USD' ? '$' : '₹'}${inr(n)}`).join('  ·  ')}
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    Across {invoices.length} invoice{invoices.length === 1 ? '' : 's'} raised to you.
                  </p>
                </Card>
                <div className="space-y-3 sm:hidden">
                  {invoices.map((i) => (
                    <Card key={i.invoiceNo} className="space-y-1 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-mono text-sm font-medium text-heading">{i.invoiceNo}</p>
                        <Badge tone={i.status === 'Paid' ? 'success' : 'warn'} label={i.status} />
                      </div>
                      <p className="text-xs text-muted">{i.docKind ?? '—'} · {day(i.invoiceDate)} · due {day(i.dueDate)}</p>
                      <p className="font-mono text-sm">{i.currency === 'USD' ? '$' : '₹'}{inr(i.amount)}</p>
                      <div className="flex flex-wrap gap-3">
                        {i.hasPdf && <button className="text-xs text-link hover:underline" onClick={() => void openInvoiceFile(i.id, 'invoice')}>Invoice PDF</button>}
                        {i.hasReceipt && <button className="text-xs text-link hover:underline" onClick={() => void openInvoiceFile(i.id, 'receipt')}>Receipt</button>}
                      </div>
                      {i.status !== 'Paid' && i.status !== 'Cancelled' && (
                        <p className="text-[10px] text-muted">Online payment is not connected yet. Pay as your Kinetic contact has advised.</p>
                      )}
                    </Card>
                  ))}
                  {invoices.length === 0 && <p className="py-8 text-center text-sm text-muted">No invoices have been raised to you yet.</p>}
                </div>
                <Card className="hidden overflow-hidden sm:block">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-line">
                          <th className={TH}>Invoice</th>
                          <th className={TH}>Kind</th>
                          <th className={TH}>Date</th>
                          <th className={TH}>Due</th>
                          <th className={TH}>Amount</th>
                          <th className={TH}>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {invoices.map((i) => (
                          <tr key={i.invoiceNo} className="border-b border-line last:border-0">
                            <td className={`${TD} font-mono font-medium`}>{i.invoiceNo}</td>
                            <td className={TD}>{i.docKind ?? '—'}</td>
                            <td className={`${TD} font-mono`}>{day(i.invoiceDate)}</td>
                            <td className={`${TD} font-mono`}>{day(i.dueDate)}</td>
                            <td className={`${TD} font-mono`}>
                              {i.currency === 'USD' ? '$' : '₹'}
                              {inr(i.amount)}
                            </td>
                            <td className={TD}>
                              <Badge tone={i.status === 'Paid' ? 'success' : 'warn'} label={i.status} />
                              <div className="mt-1 flex flex-wrap gap-2">
                                {i.hasPdf && (
                                  <button className="text-[11px] text-link hover:underline" onClick={() => void openInvoiceFile(i.id, 'invoice')}>
                                    Invoice PDF
                                  </button>
                                )}
                                {i.hasReceipt && (
                                  <button className="text-[11px] text-link hover:underline" onClick={() => void openInvoiceFile(i.id, 'receipt')}>
                                    Receipt
                                  </button>
                                )}
                              </div>
                              {i.status !== 'Paid' && i.status !== 'Cancelled' && (
                                <p className="mt-1 text-[10px] text-muted">
                                  Online payment is not connected yet. Pay as your Kinetic contact has advised.
                                </p>
                              )}
                            </td>
                          </tr>
                        ))}
                        {invoices.length === 0 && (
                          <tr>
                            <td colSpan={6} className="px-5 py-10 text-center text-sm text-muted">
                              Nothing has been invoiced to you yet.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </Card>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  )
}

/** Milestone tracking for each shipment — the "where is it" question. */
function Tracking({
  bookings,
  milestones,
}: {
  bookings: PortalBooking[]
  milestones: PortalMilestone[]
}) {
  return (
    <div className="mt-5 space-y-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <Boxes size={15} className="text-primary" /> Tracking
      </h2>
      {bookings.map((b) => {
        const defs = milestoneDefs(b.direction)
        const done = new Map(
          milestones.filter((m) => m.bookingId === b.id).map((m) => [m.key, m.completedAt]),
        )
        return (
          <Card key={b.id} className="p-4">
            <p className="font-mono text-xs font-semibold text-heading">
              {b.bookingRef}
              <span className="ml-2 font-sans font-normal text-muted">
                {b.pol || '—'} → {b.pod || '—'}
              </span>
            </p>
            <ol className="mt-3 flex flex-wrap gap-x-4 gap-y-2">
              {defs.map((d) => {
                const at = done.get(d.key)
                return (
                  <li key={d.key} className="flex items-center gap-1.5 text-[11px]">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${at ? 'bg-primary' : 'bg-line'}`}
                    />
                    <span className={at ? 'text-body' : 'text-muted'}>{d.label}</span>
                    {at && <span className="font-mono text-muted">{day(at)}</span>}
                  </li>
                )
              })}
            </ol>
          </Card>
        )
      })}
    </div>
  )
}

/**
 * A portal login with no account row.
 *
 * Said plainly rather than shown as an empty shipment list, because the two
 * look identical and mean completely different things: one is "you have no
 * shipments", the other is "nobody has told us who you are".
 */
function NotLinked() {
  return (
    <Card className="mx-auto max-w-xl p-8 text-center">
      <AlertTriangle size={28} className="mx-auto text-amber-500" />
      <h1 className="mt-3 text-xl font-bold">Your portal account is not linked yet</h1>
      <p className="mt-2 text-sm text-muted">
        Your sign-in works, but nobody has yet said which customer or agent you speak for, so
        there is nothing we can safely show you. An administrator links your account on the
        Users and Roles screen, and your shipments appear here immediately afterwards.
      </p>
      <div className="mt-5 flex justify-center gap-6 text-xs text-muted">
        <span className="flex items-center gap-1.5">
          <FileText size={13} /> Documents
        </span>
        <span className="flex items-center gap-1.5">
          <Boxes size={13} /> Tracking
        </span>
        <span className="flex items-center gap-1.5">
          <Receipt size={13} /> Statement of account
        </span>
      </div>
    </Card>
  )
}
