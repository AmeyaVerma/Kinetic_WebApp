import { useEffect, useMemo, useState } from 'react'
import { Link, Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom'
import { FileText, Home, Receipt, Ship, Stamp, Download, ArrowLeft, MessageSquare, Bell, Building2 } from 'lucide-react'
import type { AppUser } from '../../../store/useAuthStore'
import { useAuthStore } from '../../../store/useAuthStore'
import { applyPortalTab, PORTAL_SITES } from '../../../lib/portalHost'
import { hostCompanyKind } from '../../../lib/hostCompany'
import { portalStatus, portalBucket, invoiceState, invoiceCounters, DOC_SLOT_LABEL } from '../../../lib/portalStatus'
import { fetchDownloadUrl, startDownload } from '../../../lib/portalDownload'
import { HblDraftApprovals } from '../../../components/portal/HblDraftApprovals'
import { Loading } from '../../../components/ui/Loading'
import {
  PortalShell, PageHead, PCard, Counter, Banner, StatusChip, TabBar, Empty, Pager, PAGE_SIZE, P_TH, P_TD, MONO,
  type PortalMenuItem,
} from '../../../components/portalShell/PortalShell'
import {
  loadRksShipments, loadRksShipment, loadRksDocuments, loadRksInvoices, reportPayment, PROOF_TYPES, day, money, route, shipmentsCsv,
  loadRksReceipts, loadRksStatement, loadRksDetention, boxLine, statementExcel, statementPdf,
  type RksHome, type RksShipmentRow, type RksShipmentDetail, type RksDoc, type RksInvoice, type RksReceipt, type RksBox,
} from './rksPortal'
import { payNowEntry } from './payNow'
import { RequestsPage, NotificationsPage } from '../../../components/portalShell/PortalRequests'
import { DocAsksBanner, DocAsksList } from '../../../components/portalShell/DocAsks'
import { loadDocAsks, openAsks, type DocAsk } from '../../../components/portalShell/portalApi'
import { ProfilePage } from '../../../components/portalShell/PortalProfile'
import { roleCan } from '../../../lib/portalRoles'

/**
 * RKS customer portal (portal pack section 6, screens R02 to R07). Reads only through SQL 1201/1202.
 * Requests, Notifications and Company profile are shared with the Kinetic portals (components/portalShell).
 */
const today = () => new Date().toISOString().slice(0, 10)

export function RksPortal({ user, home }: { user: AppUser; home: RksHome }) {
  const { signOut } = useAuthStore()
  const company = home.companyCode
  const [rows, setRows] = useState<RksShipmentRow[] | null>(null)
  const [invoices, setInvoices] = useState<RksInvoice[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    void Promise.all([loadRksShipments(), loadRksInvoices()])
      .then(([s, i]) => { if (!cancelled) { setRows(s); setInvoices(i) } })
      .catch((e: unknown) => { if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load your shipments.') })
    return () => { cancelled = true }
  }, [])

  const toPay = (invoices ?? []).filter((i) => !i.paidAt && !i.reportedAt).length
  const menu: PortalMenuItem[] = [
    { to: '/', label: 'Home', icon: Home, primary: true },
    { to: '/shipments', label: 'Shipments', icon: Ship, primary: true, count: home.active },
    { to: '/hbl-drafts', label: 'HBL drafts', icon: Stamp, count: home.waiting },
    { to: '/documents', label: 'Documents', icon: FileText, primary: true },
    { to: '/invoices', label: 'Invoices and payments', icon: Receipt, primary: true, count: toPay },
    { to: '/requests', label: 'Requests', icon: MessageSquare },
    { to: '/notifications', label: 'Notifications', icon: Bell },
    { to: '/profile', label: 'Company profile', icon: Building2 },
  ]

  const reloadInvoices = () => void loadRksInvoices().then(setInvoices).catch(() => undefined)

  return (
    <PortalShell company={company} portal="customer" partyName={home.partyName} userName={user.name || user.email} menu={menu} onSignOut={() => void signOut()}>
      {error && <Banner colour="#B91C1C" light="#FEE2E2">{error}</Banner>}
      {!rows || !invoices ? <Loading /> : (
        <Routes>
          <Route path="/" element={<HomePage home={home} rows={rows} invoices={invoices} />} />
          <Route path="/shipments" element={<ShipmentsPage company={company} rows={rows} />} />
          <Route path="/shipments/:ref" element={<ShipmentPage company={company} />} />
          <Route path="/shipments/:ref/hbl-draft" element={<HblPage company={company} />} />
          <Route path="/hbl-drafts" element={<HblPage company={company} />} />
          <Route path="/documents" element={<DocumentsPage company={company} />} />
          <Route path="/invoices" element={<InvoicesPage company={company} tenantId={home.tenantId} invoices={invoices} canReport={roleCan(home.portalRole, 'accounts')} onChanged={reloadInvoices} />} />
          <Route path="/requests" element={<RksRequests company={company} tenantId={home.tenantId} rows={rows} canWrite={roleCan(home.portalRole, 'requests')} />} />
          <Route path="/notifications" element={<RksNotifications company={company} />} />
          <Route path="/profile" element={<RksProfile company={company} tenantId={home.tenantId} />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      )}
    </PortalShell>
  )
}

function useTab(company: RksHome['companyCode'], page: string) {
  useEffect(() => { applyPortalTab(hostCompanyKind() ?? company, 'customer', page) }, [company, page])
}

// R02 Home ------------------------------------------------------------------------------------------------------------
function HomePage({ home, rows, invoices }: { home: RksHome; rows: RksShipmentRow[]; invoices: RksInvoice[] }) {
  const site = PORTAL_SITES[home.companyCode]
  useTab(home.companyCode, 'Home')
  const moving = rows.filter((r) => portalBucket(portalStatus(r, home.companyCode)) !== 'delivered' && portalStatus(r, home.companyCode).label !== 'Cancelled').slice(0, 6)
  const waiting = rows.filter((r) => r.hblDraftWaiting)
  const owed = invoiceCounters(invoices.map((i) => ({ amount: i.amount, paidAt: i.paidAt, reportedAt: i.reportedAt, dueDate: i.dueDate })), today())
  const currency = invoices[0]?.currency ?? 'INR'
  return (
    <>
      <PageHead title={`Welcome, ${home.partyName}`} note={`Your shipments with ${site.name}`} />
      {waiting[0] && (
        <Banner colour={site.colourDark} light={site.colourLight}
          action={<Link to={`/shipments/${encodeURIComponent(waiting[0].ref)}/hbl-draft`} className="rounded-[6px] px-3 py-1.5 text-[12px] font-semibold text-white" style={{ background: site.colour }}>Review HBL draft</Link>}>
          The HBL draft for <span className={MONO}>{waiting[0].ref}</span> is waiting for your approval.
        </Banner>
      )}
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Counter label="Active shipments" value={home.active} />
        <Counter label="Waiting for you" value={home.waiting} tone={home.waiting ? 'warn' : undefined} />
        <Counter label="Arriving this week" value={home.arrivingWeek} />
        <Counter label="To pay" value={money(owed.outstanding, currency)} tone={owed.overdue ? 'bad' : undefined} />
      </div>
      <PCard title="Shipments on the move" actions={<Link to="/shipments" className="text-[12px] font-semibold" style={{ color: site.colour }}>See all</Link>} pad={false}>
        {moving.length === 0 ? <Empty>Nothing is moving right now.</Empty> : <ShipmentTable company={home.companyCode} rows={moving} compact />}
      </PCard>
    </>
  )
}

// R03 Shipments -------------------------------------------------------------------------------------------------------
type ShipTab = 'all' | 'active' | 'arriving' | 'delivered'
const MODE_FILTERS = ['Import', 'Export', 'Sea FCL', 'Sea LCL', 'Air'] as const

function ShipmentsPage({ company, rows }: { company: RksHome['companyCode']; rows: RksShipmentRow[] }) {
  const site = PORTAL_SITES[company]
  useTab(company, 'Shipments')
  const [tab, setTab] = useState<ShipTab>('all')
  const [q, setQ] = useState('')
  const [filters, setFilters] = useState<string[]>([])
  const [page, setPage] = useState(0)
  const withStatus = useMemo(() => rows.map((r) => ({ r, st: portalStatus(r, company) })), [rows, company])
  const count = (t: ShipTab) => (t === 'all' ? withStatus.length : withStatus.filter((x) => portalBucket(x.st) === t).length)
  const shown = withStatus.filter(({ r, st }) => {
    if (tab !== 'all' && portalBucket(st) !== tab) return false
    for (const f of filters) {
      if ((f === 'Import' || f === 'Export') && (r.direction ?? '').toLowerCase() !== f.toLowerCase()) return false
      if (f !== 'Import' && f !== 'Export' && r.mode !== f) return false
    }
    const needle = q.trim().toLowerCase()
    if (!needle) return true
    return [r.ref, r.hblNo, r.customerReference].some((v) => (v ?? '').toLowerCase().includes(needle))
  })
  const exportCsv = () => {
    const csv = shipmentsCsv(shown.map(({ r, st }) => ({ ref: r.ref, customerReference: r.customerReference, route: route(r), mode: r.mode, status: st.label, etd: day(r.etd), eta: day(r.eta) })))
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
    a.download = 'shipments.csv'
    a.click()
    URL.revokeObjectURL(a.href)
  }
  return (
    <>
      <PageHead title="Shipments" note="Every import and export booked with us, all modes."
        actions={<div className="flex items-center gap-2">
          {/* Features 19 Dec, section 4: a booking request goes to RKS as a request (Requests screen, no new form) */}
          <Link to={`/requests?topic=${encodeURIComponent('Booking request')}`} className="rounded-[6px] px-3 py-1.5 text-[12px] font-semibold text-white" style={{ background: site.colour }}>Ask for a booking</Link>
          <button type="button" onClick={exportCsv} className="rounded-[6px] border border-[#E2E8F0] bg-white px-3 py-1.5 text-[12px] font-semibold">Export list</button>
        </div>} />
      <TabBar colour={site.colour} value={tab} onChange={(t) => { setTab(t); setPage(0) }}
        tabs={(['all', 'active', 'arriving', 'delivered'] as ShipTab[]).map((k) => ({ key: k, label: k[0].toUpperCase() + k.slice(1), count: count(k) }))} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input value={q} onChange={(e) => { setQ(e.target.value); setPage(0) }} placeholder="Search booking, HBL or your reference"
          className="w-full max-w-[320px] rounded-[6px] border border-[#CBD5E1] bg-white px-3 py-2 text-[13px]" aria-label="Search shipments" />
        {MODE_FILTERS.map((f) => {
          const on = filters.includes(f)
          return (
            <button key={f} type="button" aria-pressed={on} onClick={() => { setFilters(on ? filters.filter((x) => x !== f) : [...filters, f]); setPage(0) }}
              className="rounded-full border px-2.5 py-1 text-[12px]"
              style={{ borderColor: on ? site.colour : '#CBD5E1', background: on ? site.colourLight : '#fff', color: on ? site.colourDark : '#475569' }}>{f}</button>
          )
        })}
      </div>
      <PCard pad={false}>
        {shown.length === 0 ? <Empty>No shipments match.</Empty> : (
          <>
            <ShipmentTable company={company} rows={shown.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((x) => x.r)} />
            <Pager page={page} total={shown.length} onPage={setPage} />
          </>
        )}
      </PCard>
    </>
  )
}

function ShipmentTable({ company, rows, compact }: { company: RksHome['companyCode']; rows: RksShipmentRow[]; compact?: boolean }) {
  const navigate = useNavigate()
  const open = (ref: string) => navigate(`/shipments/${encodeURIComponent(ref)}`)
  return (
    <>
      <table className="hidden w-full md:table">
        <thead className="bg-[#F8FAFC]"><tr>
          <th className={P_TH}>Booking</th>{!compact && <th className={P_TH}>Your ref</th>}<th className={P_TH}>Route</th><th className={P_TH}>Mode</th>
          <th className={P_TH}>Status</th>{!compact && <th className={P_TH}>ETD</th>}<th className={P_TH}>ETA</th>
        </tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="cursor-pointer border-t border-[#EEF2F6] hover:bg-[#F8FAFC]" onClick={() => open(r.ref)}>
              <td className={P_TD}><Link to={`/shipments/${encodeURIComponent(r.ref)}`} className={`${MONO} font-semibold`} onClick={(e) => e.stopPropagation()}>{r.ref}</Link></td>
              {!compact && <td className={P_TD}>{r.customerReference ?? '—'}</td>}
              <td className={P_TD}>{route(r)}</td>
              <td className={P_TD}>{r.direction ? `${r.direction} · ` : ''}{r.mode}</td>
              <td className={P_TD}><StatusChip status={portalStatus(r, company)} /></td>
              {!compact && <td className={P_TD}>{day(r.etd)}</td>}
              <td className={P_TD}>{day(r.eta)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {/* Phone: cards */}
      <ul className="divide-y divide-[#EEF2F6] md:hidden">
        {rows.map((r) => (
          <li key={r.id}>
            <Link to={`/shipments/${encodeURIComponent(r.ref)}`} className="block px-4 py-3">
              <div className="flex items-center justify-between gap-2"><span className={`${MONO} font-semibold`}>{r.ref}</span><StatusChip status={portalStatus(r, company)} /></div>
              <p className="mt-1 text-[12px] text-[#64748B]">{route(r)} · {r.mode} · ETA {day(r.eta)}</p>
            </Link>
          </li>
        ))}
      </ul>
    </>
  )
}

// R04 Shipment detail -------------------------------------------------------------------------------------------------
function ShipmentPage({ company }: { company: RksHome['companyCode'] }) {
  const { ref = '' } = useParams()
  const site = PORTAL_SITES[company]
  useTab(company, ref)
  const [d, setD] = useState<RksShipmentDetail | null | undefined>(undefined)
  const [err, setErr] = useState('')
  const [boxes, setBoxes] = useState<RksBox[]>([])
  useEffect(() => {
    let cancelled = false
    void loadRksShipment(ref).then((x) => { if (!cancelled) setD(x) }).catch((e: unknown) => { if (!cancelled) { setErr(e instanceof Error ? e.message : 'Could not load the shipment.'); setD(null) } })
    // SQL 1620: detention running per box (import sea FCL). Missing before 1620 is applied: the boxes simply show no line.
    void loadRksDetention().then((all) => { if (!cancelled) setBoxes(all.filter((b) => b.ref === ref)) }).catch(() => undefined)
    return () => { cancelled = true }
  }, [ref])
  if (d === undefined) return <Loading />
  if (!d) return <><BackLink /><Empty>{err || 'That shipment was not found.'}</Empty></>
  const st = portalStatus(d, company)
  const import_ = (d.direction ?? '').toLowerCase() === 'import'
  const facts: [string, string | null][] = [
    ['Shipper', d.shipper], ['Consignee', d.consignee], ['Notify party', d.notifyParty],
    ['Port of loading', d.portOfLoading || d.origin], ['Port of discharge', d.destination], ['Final destination', d.fpod],
    ['Vessel and voyage', [d.vesselName, d.voyageNo].filter(Boolean).join(' / ') || null], ['HBL number', d.hblNo],
    ['Commodity', d.commodity], ['Packages', [d.packages, d.packageType].filter(Boolean).join(' ') || null],
    ['Gross weight (kg)', d.grossWeightKg], ['ETD', day(d.etd)], ['ETA', day(d.eta)],
    ['Free days', d.freeDays ? String(d.freeDays) : null], ['Free until', d.freeUntil ? day(d.freeUntil) : null],
  ]
  return (
    <>
      <BackLink />
      <PageHead title={d.ref} note={`${d.direction ? d.direction + ' · ' : ''}${d.mode} · ${route(d)}${d.customerReference ? ' · Your ref ' + d.customerReference : ''}`}
        actions={<div className="flex items-center gap-2"><StatusChip status={st} />
          <Link to={`/requests?ref=${encodeURIComponent(d.ref)}`} className="rounded-[6px] border border-[#E2E8F0] bg-white px-3 py-1.5 text-[12px] font-semibold">Message {company === 'rks' ? 'RKS' : site.name}</Link></div>} />
      {d.hblDraftWaiting && (
        <Banner colour={site.colourDark} light={site.colourLight}
          action={<Link to={`/shipments/${encodeURIComponent(d.ref)}/hbl-draft`} className="rounded-[6px] px-3 py-1.5 text-[12px] font-semibold text-white" style={{ background: site.colour }}>Review HBL draft</Link>}>
          The HBL draft is waiting for your approval.
        </Banner>
      )}
      {d.doIssued && import_ && <Banner colour="#047857" light="#D1FAE5">The delivery order is ready. Your CHA can collect it from us.</Banner>}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2"><PCard title="Shipment details">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
            {facts.map(([k, v]) => (
              <div key={k}><dt className="text-[11px] uppercase tracking-wide text-[#64748B]">{k}</dt><dd className="text-[13px]">{v || '—'}</dd></div>
            ))}
          </dl>
        </PCard></div>
        <div className="flex flex-col gap-4">
          <PCard title="Containers" pad={false}>
            {d.containers.length === 0 ? <Empty>No containers listed yet.</Empty> : (
              <ul className="divide-y divide-[#EEF2F6]">
                {d.containers.map((c) => {
                  const box = boxes.find((b) => b.containerNo === c.containerNo)
                  const line = box ? boxLine(box) : null
                  const tone = line?.tone === 'bad' ? '#B91C1C' : line?.tone === 'warn' ? '#B45309' : line?.tone === 'ok' ? '#047857' : '#64748B'
                  return (
                    <li key={c.containerNo} className="px-4 py-2.5">
                      <p className={`${MONO} font-semibold`}>{c.containerNo}</p>
                      <p className="text-[12px] text-[#64748B]">{[c.sizeType, c.sealNo ? `Seal ${c.sealNo}` : null].filter(Boolean).join(' · ') || '—'}</p>
                      {line && <p className="mt-0.5 text-[12px] font-medium" style={{ color: tone }}>{line.text}</p>}
                    </li>
                  )
                })}
              </ul>
            )}
          </PCard>
          <PCard title="Documents" pad={false}><DocList docs={d.documents} /></PCard>
        </div>
      </div>
    </>
  )
}

function BackLink() {
  return <Link to="/shipments" className="mb-3 inline-flex items-center gap-1 text-[12px] text-[#64748B]"><ArrowLeft size={13} aria-hidden /> Shipments</Link>
}

// R05 HBL drafts: the existing W3 approvals (rks_portal_hbl_drafts / rks_portal_decide_hbl_draft) inside the new frame.
function HblPage({ company }: { company: RksHome['companyCode'] }) {
  useTab(company, 'HBL drafts')
  return (
    <>
      <PageHead title="HBL drafts" note="Approve the draft, or tell us what should change. Only your booking login can approve." />
      <PCard><HblDraftApprovals /></PCard>
    </>
  )
}

// R06 Documents -------------------------------------------------------------------------------------------------------
function DocumentsPage({ company }: { company: RksHome['companyCode'] }) {
  useTab(company, 'Documents')
  const [docs, setDocs] = useState<RksDoc[] | null>(null)
  const [err, setErr] = useState('')
  const [type, setType] = useState('')
  const [page, setPage] = useState(0)
  const [asks, setAsks] = useState<DocAsk[]>([])
  const [view, setView] = useState<'published' | 'asked'>('published')
  useEffect(() => { void loadRksDocuments().then(setDocs).catch((e: unknown) => { setErr(e instanceof Error ? e.message : 'Could not load documents.'); setDocs([]) }) }, [])
  useEffect(() => { void loadDocAsks().then(setAsks).catch((e: unknown) => setErr(e instanceof Error ? e.message : 'Could not load what is asked from you.')) }, [])
  if (!docs) return <Loading />
  const types = [...new Set(docs.map((d) => d.slot))]
  const shown = docs.filter((d) => !type || d.slot === type)
  const colour = PORTAL_SITES[company].colour
  return (
    <>
      <PageHead title="Documents" note="Everything we have published to you, and what we have asked you for." />
      {err && <Banner colour="#B91C1C" light="#FEE2E2">{err}</Banner>}
      <DocAsksBanner company={company} asks={asks} onShow={view === 'asked' ? undefined : () => setView('asked')} />
      <TabBar colour={colour} value={view} onChange={setView} tabs={[{ key: 'published', label: 'Published', count: docs.length }, { key: 'asked', label: 'Asked from you', count: openAsks(asks).length }]} />
      {view === 'asked' ? <DocAsksList asks={asks} threadPath="/requests" /> : <>
      {types.length > 1 && (
        <select value={type} onChange={(e) => { setType(e.target.value); setPage(0) }} className="mb-3 rounded-[6px] border border-[#CBD5E1] bg-white px-3 py-2 text-[13px]" aria-label="Document type">
          <option value="">All types</option>
          {types.map((t) => <option key={t} value={t}>{DOC_SLOT_LABEL[t] ?? t}</option>)}
        </select>
      )}
      <PCard pad={false}>
        <DocList docs={shown.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)} withBooking />
        <Pager page={page} total={shown.length} onPage={setPage} />
      </PCard>
      </>}
    </>
  )
}

function DocList({ docs, withBooking }: { docs: RksDoc[]; withBooking?: boolean }) {
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const get = async (id: string) => {
    setBusy(id); setErr('')
    try { startDownload(await fetchDownloadUrl({ ff_doc_file_id: id })) } catch (e) { setErr(e instanceof Error ? e.message : 'Could not download.') } finally { setBusy('') }
  }
  if (docs.length === 0) return <Empty>No documents yet.</Empty>
  return (
    <>
      {err && <p className="px-4 pt-3 text-[12px] text-[#B91C1C]" role="alert">{err}</p>}
      <ul className="divide-y divide-[#EEF2F6]">
        {docs.map((d) => (
          <li key={d.id} className="flex items-center gap-3 px-4 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium">{DOC_SLOT_LABEL[d.slot] ?? d.slot}{d.version > 1 ? ` · v${d.version}` : ''}</p>
              <p className="truncate text-[11px] text-[#64748B]">{withBooking && d.bookingRef ? <span className={MONO}>{d.bookingRef} · </span> : null}{d.fileName} · {day(d.publishedAt)}</p>
            </div>
            <button type="button" disabled={busy === d.id} onClick={() => void get(d.id)} className="inline-flex items-center gap-1 rounded-[6px] border border-[#E2E8F0] px-2.5 py-1 text-[12px] disabled:opacity-50">
              <Download size={13} aria-hidden /> Download
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}

// R07 Invoices and payments -------------------------------------------------------------------------------------------
type InvTab = 'due' | 'sent' | 'paid' | 'receipts'
function InvoicesPage({ company, tenantId, invoices, canReport, onChanged }: { company: RksHome['companyCode']; tenantId: string; invoices: RksInvoice[]; canReport: boolean; onChanged: () => void }) {
  const site = PORTAL_SITES[company]
  useTab(company, 'Invoices')
  const t = today()
  const [tab, setTab] = useState<InvTab>('due')
  const [reporting, setReporting] = useState<RksInvoice | null>(null)
  const [err, setErr] = useState('')
  const [receipts, setReceipts] = useState<RksReceipt[] | null>(null)
  const [paying, setPaying] = useState('')
  useEffect(() => { void loadRksReceipts().then(setReceipts).catch(() => setReceipts([])) }, [invoices])
  const c = invoiceCounters(invoices.map((i) => ({ amount: i.amount, paidAt: i.paidAt, reportedAt: i.reportedAt, dueDate: i.dueDate })), t)
  const cur = invoices[0]?.currency ?? 'INR'
  const bucket = (i: RksInvoice): InvTab => { const st = invoiceState(i, t); return st === 'paid' ? 'paid' : st === 'sent' ? 'sent' : 'due' }
  const shown = invoices.filter((i) => bucket(i) === tab)
  const pdf = async (id: string) => { setErr(''); try { startDownload(await fetchDownloadUrl({ invoice_id: id })) } catch (e) { setErr(e instanceof Error ? e.message : 'Could not open the invoice.') } }
  const receiptPdf = async (invoiceId: string) => { setErr(''); try { startDownload(await fetchDownloadUrl({ invoice_id: invoiceId, kind: 'receipt' })) } catch (e) { setErr(e instanceof Error ? e.message : 'Could not open the receipt.') } }
  // Features 19 Dec, section 4: Pay now opens online payment (feature 1). Until that build is live the button explains itself.
  const pay = async (i: RksInvoice) => {
    if (!payNowEntry) return
    setErr(''); setPaying(i.id)
    try { await payNowEntry(i.id) } catch (e) { setErr(e instanceof Error ? e.message : 'Could not open the payment page.') } finally { setPaying('') }
  }
  return (
    <>
      <PageHead title="Invoices and payments" note="Invoices we have sent you. We mark an invoice paid once the money reaches our bank." />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Counter label="Outstanding" value={money(c.outstanding, cur)} />
        <Counter label="Due this week" value={money(c.dueWeek, cur)} tone={c.dueWeek ? 'warn' : undefined} />
        <Counter label="Overdue" value={money(c.overdue, cur)} tone={c.overdue ? 'bad' : undefined} />
        <Counter label="Paid this month" value={money(c.paidMonth, cur)} />
      </div>
      {err && <Banner colour="#B91C1C" light="#FEE2E2">{err}</Banner>}
      <TabBar colour={site.colour} value={tab} onChange={setTab}
        tabs={[{ key: 'due', label: 'To pay', count: invoices.filter((i) => bucket(i) === 'due').length }, { key: 'sent', label: 'Payment sent', count: invoices.filter((i) => bucket(i) === 'sent').length }, { key: 'paid', label: 'Paid', count: invoices.filter((i) => bucket(i) === 'paid').length }, { key: 'receipts', label: 'Receipts', count: receipts?.length ?? 0 }]} />
      {tab === 'receipts' ? (
        <PCard pad={false}>
          {!receipts ? <Loading /> : receipts.length === 0 ? <Empty>No payments recorded yet.</Empty> : (
            <ul className="divide-y divide-[#EEF2F6]">
              {receipts.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-semibold">Payment for <span className={MONO}>{r.invoiceNo ?? 'invoice'}</span></p>
                    <p className="text-[12px] text-[#64748B]">{day(r.receivedOn)}{r.bookingRef ? <> · <span className={MONO}>{r.bookingRef}</span></> : null}{r.mode ? ` · ${r.mode}` : ''}{r.reference ? ` · ${r.reference}` : ''}{r.tdsAmount ? ` · TDS ${money(r.tdsAmount, r.currency)}` : ''}</p>
                  </div>
                  <p className="text-[14px] font-semibold tabular-nums">{money(r.amount, r.currency)}</p>
                  {r.hasReceiptPdf && <button type="button" onClick={() => void receiptPdf(r.invoiceId)} className="rounded-[6px] border border-[#E2E8F0] px-2.5 py-1 text-[12px]">Receipt</button>}
                </li>
              ))}
            </ul>
          )}
        </PCard>
      ) : (
        <PCard pad={false}>
          {shown.length === 0 ? <Empty>No invoices here.</Empty> : (
            <ul className="divide-y divide-[#EEF2F6]">
              {shown.map((i) => {
                const st = invoiceState(i, t)
                const open = st !== 'paid' && st !== 'sent'
                return (
                  <li key={i.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <p className={`${MONO} font-semibold`}>{i.invoiceNo ?? i.docKind}</p>
                      <p className="text-[12px] text-[#64748B]">{i.bookingRef ? <span className={MONO}>{i.bookingRef} · </span> : null}Due {day(i.dueDate)}{st === 'overdue' ? ' · Overdue' : ''}</p>
                    </div>
                    <p className="text-[14px] font-semibold tabular-nums">{money(i.amount, i.currency)}</p>
                    {i.hasPdf && <button type="button" onClick={() => void pdf(i.id)} className="rounded-[6px] border border-[#E2E8F0] px-2.5 py-1 text-[12px]">PDF</button>}
                    {open && canReport && (payNowEntry
                      ? <button type="button" disabled={paying === i.id} onClick={() => void pay(i)} className="rounded-[6px] px-2.5 py-1 text-[12px] font-semibold text-white disabled:opacity-50" style={{ background: site.colour }}>{paying === i.id ? 'Opening…' : 'Pay now'}</button>
                      : <button type="button" disabled title="Online payment opens here soon. Until then, pay by bank transfer and tell us below." className="cursor-not-allowed rounded-[6px] px-2.5 py-1 text-[12px] font-semibold text-white opacity-50" style={{ background: site.colour }}>Pay now</button>)}
                    {open && canReport && (
                      <button type="button" onClick={() => setReporting(i)} className="rounded-[6px] border px-2.5 py-1 text-[12px] font-semibold" style={{ borderColor: site.colour, color: site.colourDark }}>I have paid</button>
                    )}
                    {st === 'sent' && <span className="text-[12px] text-[#64748B]">We are checking your payment</span>}
                  </li>
                )
              })}
            </ul>
          )}
          {!payNowEntry && invoices.some((i) => bucket(i) === 'due') && <p className="border-t border-[#EEF2F6] px-4 py-2 text-[12px] text-[#64748B]">Online payment opens here soon. Until then, pay by bank transfer and use I have paid.</p>}
        </PCard>
      )}
      <StatementCard colour={site.colour} />
      {reporting && <ReportPayment invoice={reporting} tenantId={tenantId} colour={site.colour} companyShort={company === 'rks' ? 'RKS' : site.name} onClose={() => setReporting(null)} onDone={() => { setReporting(null); onChanged() }} />}
    </>
  )
}

/** Features 19 Dec, section 4 (open point settled: yes, PDF and Excel). Published invoices, payments, TDS and advances, in INR. */
function StatementCard({ colour }: { colour: string }) {
  const t = today()
  const fyStart = (() => { const d = new Date(); const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; return `${y}-04-01` })()
  const [from, setFrom] = useState(fyStart)
  const [to, setTo] = useState(t)
  const [busy, setBusy] = useState<'' | 'pdf' | 'xlsx'>('')
  const [err, setErr] = useState('')
  const get = async (kind: 'pdf' | 'xlsx') => {
    setErr(''); setBusy(kind)
    const tab = kind === 'pdf' ? window.open('', '_blank') : null // opened in the tap; phone browsers block a tab opened later
    try {
      const st = await loadRksStatement(from, to)
      if (!st) throw new Error('No statement for this login.')
      const name = `Statement ${st.party} ${from} to ${to}`
      if (kind === 'xlsx') {
        const blob = await statementExcel(st)
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${name}.xlsx`; a.click(); URL.revokeObjectURL(a.href)
      } else {
        const href = URL.createObjectURL(await statementPdf(st))
        if (tab) tab.location.href = href; else window.open(href, '_blank')
      }
    } catch (e) { tab?.close(); setErr(e instanceof Error ? e.message : 'Could not make the statement.') }
    setBusy('')
  }
  const input = 'mt-1 rounded-[6px] border border-[#CBD5E1] px-3 py-1.5 text-[13px]'
  return (
    <div className="mt-5"><PCard title="Statement of account">
      <p className="mb-3 text-[12px] text-[#64748B]">Every invoice we have sent you, with payments and TDS, and the balance in rupees.</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-[12px] font-medium">From<input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className={`block ${input}`} /></label>
        <label className="text-[12px] font-medium">To<input type="date" value={to} min={from} max={t} onChange={(e) => setTo(e.target.value)} className={`block ${input}`} /></label>
        <button type="button" disabled={!!busy || !from || !to} onClick={() => void get('pdf')} className="rounded-[6px] px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50" style={{ background: colour }}>{busy === 'pdf' ? 'Preparing…' : 'Download PDF'}</button>
        <button type="button" disabled={!!busy || !from || !to} onClick={() => void get('xlsx')} className="rounded-[6px] border border-[#E2E8F0] bg-white px-3 py-1.5 text-[12px] font-semibold disabled:opacity-50">{busy === 'xlsx' ? 'Preparing…' : 'Download Excel'}</button>
      </div>
      {err && <p className="mt-2 text-[12px] text-[#B91C1C]" role="alert">{err}</p>}
    </PCard></div>
  )
}

function ReportPayment({ invoice, tenantId, colour, companyShort, onClose, onDone }: { invoice: RksInvoice; tenantId: string; colour: string; companyShort: string; onClose: () => void; onDone: () => void }) {
  const [paidOn, setPaidOn] = useState(today())
  const [amount, setAmount] = useState(String(invoice.amount))
  const [ref, setRef] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const submit = async () => {
    setBusy(true); setErr('')
    try { await reportPayment(invoice.id, paidOn, Number(amount), ref, file && tenantId ? { file, tenantId } : undefined); onDone() } catch (e) { setErr(e instanceof Error ? e.message : 'Could not save.') } finally { setBusy(false) }
  }
  const input = 'mt-1 w-full rounded-[6px] border border-[#CBD5E1] px-3 py-2 text-[13px]'
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 sm:items-center" role="dialog" aria-modal="true" aria-label={`Tell ${companyShort} you have paid`}>
      <div className="w-full max-w-[420px] rounded-t-[12px] bg-white p-5 sm:rounded-[12px]">
        <h2 className="text-[16px] font-semibold">Tell {companyShort} you have paid</h2>
        <p className="mt-1 text-[12px] text-[#64748B]">Invoice <span className={MONO}>{invoice.invoiceNo}</span>. We check this against our bank and then mark it paid.</p>
        <label className="mt-4 block text-[12px] font-medium">Paid on<input type="date" value={paidOn} max={today()} onChange={(e) => setPaidOn(e.target.value)} className={input} /></label>
        <label className="mt-3 block text-[12px] font-medium">Amount ({invoice.currency})<input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={input} /></label>
        <label className="mt-3 block text-[12px] font-medium">UTR or cheque number<input value={ref} onChange={(e) => setRef(e.target.value)} className={input} /></label>
        <label className="mt-3 block text-[12px] font-medium">Payment advice or screenshot (optional, PDF or photo, up to 10 MB)
          <input type="file" accept={PROOF_TYPES.join(',')} onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="mt-1 block w-full text-[12px]" />
        </label>
        {err && <p className="mt-3 text-[12px] text-[#B91C1C]" role="alert">{err}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-[6px] border border-[#E2E8F0] px-3 py-1.5 text-[13px]">Cancel</button>
          <button type="button" disabled={busy || !ref.trim() || !(Number(amount) > 0)} onClick={() => void submit()} className="rounded-[6px] px-3 py-1.5 text-[13px] font-semibold text-white disabled:opacity-50" style={{ background: colour }}>Send</button>
        </div>
      </div>
    </div>
  )
}

// R08 Requests and R10 Notifications (shared with the Kinetic portals) ------------------------------------------------
function RksRequests({ company, tenantId, rows, canWrite }: { company: RksHome['companyCode']; tenantId: string; rows: RksShipmentRow[]; canWrite: boolean }) {
  useTab(company, 'Requests')
  const refs = useMemo(() => rows.map((r) => ({ ref: r.ref, note: r.customerReference })), [rows])
  return <RequestsPage company={company} tenantId={tenantId} refs={refs} canWrite={canWrite} shipmentHref={(ref) => `/shipments/${encodeURIComponent(ref)}`} />
}
function RksNotifications({ company }: { company: RksHome['companyCode'] }) {
  useTab(company, 'Notifications')
  return <NotificationsPage company={company} />
}
// R09 Company profile and KYC (shared with the Kinetic portals) --------------------------------------------------------
function RksProfile({ company, tenantId }: { company: RksHome['companyCode']; tenantId: string }) {
  useTab(company, 'Company profile')
  return <ProfilePage company={company} tenantId={tenantId} />
}
