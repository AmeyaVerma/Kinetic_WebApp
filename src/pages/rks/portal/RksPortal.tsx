import { useEffect, useMemo, useState } from 'react'
import { Link, Navigate, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { FileText, Home, Receipt, Ship, Stamp, Download, ArrowLeft, MessageSquare, Bell } from 'lucide-react'
import type { AppUser } from '../../../store/useAuthStore'
import { useAuthStore } from '../../../store/useAuthStore'
import { applyPortalTab, PORTAL_SITES } from '../../../lib/portalHost'
import { hostCompanyKind } from '../../../lib/hostCompany'
import { portalStatus, portalBucket, invoiceState, invoiceCounters, noticeGroup, DOC_SLOT_LABEL } from '../../../lib/portalStatus'
import { fetchDownloadUrl, startDownload } from '../../../lib/portalDownload'
import { HblDraftApprovals } from '../../../components/portal/HblDraftApprovals'
import { Loading } from '../../../components/ui/Loading'
import {
  PortalShell, PageHead, PCard, Counter, Banner, StatusChip, TabBar, Empty, Pager, PAGE_SIZE, P_TH, P_TD, MONO,
  type PortalMenuItem,
} from '../../../components/portalShell/PortalShell'
import {
  loadRksShipments, loadRksShipment, loadRksDocuments, loadRksInvoices, reportPayment, PROOF_TYPES, loadRksThreads, loadRksThreadMessages, newRksThread, replyRksThread, loadNotices, markNoticesRead, day, money, route, shipmentsCsv,
  type RksHome, type RksShipmentRow, type RksShipmentDetail, type RksDoc, type RksInvoice, type RksThread, type RksThreadMessage, type PortalNotice,
} from './rksPortal'

/**
 * RKS customer portal (portal pack section 6, screens R02 to R07). Reads only through SQL 1201/1202.
 * Requests, Company profile and Notifications follow in phase 5 (docs/PORTAL_PLAN.md).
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
          <Route path="/invoices" element={<InvoicesPage company={company} tenantId={home.tenantId} invoices={invoices} canReport={home.portalRole !== 'Viewer'} onChanged={reloadInvoices} />} />
          <Route path="/requests" element={<RequestsPage company={company} rows={rows} />} />
          <Route path="/notifications" element={<NotificationsPage company={company} />} />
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
        actions={<button type="button" onClick={exportCsv} className="rounded-[6px] border border-[#E2E8F0] bg-white px-3 py-1.5 text-[12px] font-semibold">Export list</button>} />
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
  useEffect(() => {
    let cancelled = false
    void loadRksShipment(ref).then((x) => { if (!cancelled) setD(x) }).catch((e: unknown) => { if (!cancelled) { setErr(e instanceof Error ? e.message : 'Could not load the shipment.'); setD(null) } })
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
                {d.containers.map((c) => (
                  <li key={c.containerNo} className="px-4 py-2.5">
                    <p className={`${MONO} font-semibold`}>{c.containerNo}</p>
                    <p className="text-[12px] text-[#64748B]">{[c.sizeType, c.sealNo ? `Seal ${c.sealNo}` : null].filter(Boolean).join(' · ') || '—'}</p>
                  </li>
                ))}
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
  useEffect(() => { void loadRksDocuments().then(setDocs).catch((e: unknown) => { setErr(e instanceof Error ? e.message : 'Could not load documents.'); setDocs([]) }) }, [])
  if (!docs) return <Loading />
  const types = [...new Set(docs.map((d) => d.slot))]
  const shown = docs.filter((d) => !type || d.slot === type)
  return (
    <>
      <PageHead title="Documents" note="Everything we have published to you." />
      {err && <Banner colour="#B91C1C" light="#FEE2E2">{err}</Banner>}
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
type InvTab = 'due' | 'sent' | 'paid'
function InvoicesPage({ company, tenantId, invoices, canReport, onChanged }: { company: RksHome['companyCode']; tenantId: string; invoices: RksInvoice[]; canReport: boolean; onChanged: () => void }) {
  const site = PORTAL_SITES[company]
  useTab(company, 'Invoices')
  const t = today()
  const [tab, setTab] = useState<InvTab>('due')
  const [reporting, setReporting] = useState<RksInvoice | null>(null)
  const [err, setErr] = useState('')
  const c = invoiceCounters(invoices.map((i) => ({ amount: i.amount, paidAt: i.paidAt, reportedAt: i.reportedAt, dueDate: i.dueDate })), t)
  const cur = invoices[0]?.currency ?? 'INR'
  const bucket = (i: RksInvoice): InvTab => { const st = invoiceState(i, t); return st === 'paid' ? 'paid' : st === 'sent' ? 'sent' : 'due' }
  const shown = invoices.filter((i) => bucket(i) === tab)
  const pdf = async (id: string) => { setErr(''); try { startDownload(await fetchDownloadUrl({ invoice_id: id })) } catch (e) { setErr(e instanceof Error ? e.message : 'Could not open the invoice.') } }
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
        tabs={[{ key: 'due', label: 'To pay', count: invoices.filter((i) => bucket(i) === 'due').length }, { key: 'sent', label: 'Payment sent', count: invoices.filter((i) => bucket(i) === 'sent').length }, { key: 'paid', label: 'Paid', count: invoices.filter((i) => bucket(i) === 'paid').length }]} />
      <PCard pad={false}>
        {shown.length === 0 ? <Empty>No invoices here.</Empty> : (
          <ul className="divide-y divide-[#EEF2F6]">
            {shown.map((i) => {
              const st = invoiceState(i, t)
              return (
                <li key={i.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className={`${MONO} font-semibold`}>{i.invoiceNo ?? i.docKind}</p>
                    <p className="text-[12px] text-[#64748B]">{i.bookingRef ? <span className={MONO}>{i.bookingRef} · </span> : null}Due {day(i.dueDate)}{st === 'overdue' ? ' · Overdue' : ''}</p>
                  </div>
                  <p className="text-[14px] font-semibold tabular-nums">{money(i.amount, i.currency)}</p>
                  {i.hasPdf && <button type="button" onClick={() => void pdf(i.id)} className="rounded-[6px] border border-[#E2E8F0] px-2.5 py-1 text-[12px]">PDF</button>}
                  {st !== 'paid' && st !== 'sent' && canReport && (
                    <button type="button" onClick={() => setReporting(i)} className="rounded-[6px] px-2.5 py-1 text-[12px] font-semibold text-white" style={{ background: site.colour }}>I have paid</button>
                  )}
                  {st === 'sent' && <span className="text-[12px] text-[#64748B]">We are checking your payment</span>}
                </li>
              )
            })}
          </ul>
        )}
      </PCard>
      {reporting && <ReportPayment invoice={reporting} tenantId={tenantId} colour={site.colour} companyShort={company === 'rks' ? 'RKS' : site.name} onClose={() => setReporting(null)} onDone={() => { setReporting(null); onChanged() }} />}
    </>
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

// R08 Requests ------------------------------------------------------------------------------------------------------
function RequestsPage({ company, rows }: { company: RksHome['companyCode']; rows: RksShipmentRow[] }) {
  const site = PORTAL_SITES[company]
  const short = company === 'rks' ? 'RKS' : site.name
  useTab(company, 'Requests')
  const [params] = useSearchParams()
  const [threads, setThreads] = useState<RksThread[] | null>(null)
  const [err, setErr] = useState('')
  const [tab, setTab] = useState<'Open' | 'Closed'>('Open')
  const [openId, setOpenId] = useState<string | null>(null)
  const [composing, setComposing] = useState(!!params.get('ref'))
  const reload = () => void loadRksThreads().then((t) => { setThreads(t); setErr('') }).catch((e: unknown) => { setThreads([]); setErr(e instanceof Error ? e.message : 'Could not load requests.') })
  useEffect(reload, [])
  if (!threads) return <Loading />
  const shown = threads.filter((t) => t.status === tab)
  const current = threads.find((t) => t.id === openId) ?? null
  return (
    <>
      <PageHead title="Requests" note={`Ask ${short} anything about a shipment, document or invoice.`}
        actions={<button type="button" onClick={() => { setComposing(true); setOpenId(null) }} className="rounded-[6px] px-3 py-1.5 text-[12px] font-semibold text-white" style={{ background: site.colour }}>New request</button>} />
      {err && <Banner colour="#B91C1C" light="#FEE2E2">{err}</Banner>}
      <TabBar colour={site.colour} value={tab} onChange={(k) => { setTab(k); setOpenId(null) }}
        tabs={[{ key: 'Open', label: 'Open', count: threads.filter((t) => t.status === 'Open').length }, { key: 'Closed', label: 'Closed', count: threads.filter((t) => t.status === 'Closed').length }]} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <PCard pad={false}>
          {shown.length === 0 ? <Empty>No {tab.toLowerCase()} requests.</Empty> : (
            <ul className="divide-y divide-[#EEF2F6]">
              {shown.map((t) => (
                <li key={t.id}>
                  <button type="button" onClick={() => { setOpenId(t.id); setComposing(false) }} className="block w-full px-4 py-3 text-left hover:bg-[#F8FAFC]" style={t.id === openId ? { background: site.colourLight } : undefined}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[13px] font-semibold">{t.topic}</span>
                      <span className="shrink-0 text-[11px] text-[#64748B]">{day(t.updatedAt)}</span>
                    </div>
                    <p className="mt-0.5 text-[12px] text-[#64748B]">{t.bookingRef ? <span className={MONO}>{t.bookingRef}</span> : 'General'} · {t.status === 'Closed' ? 'Closed' : t.lastFromPortal ? `With ${short}` : 'Reply from ' + short}</p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </PCard>
        <div>
          {composing ? <NewRequest rows={rows} colour={site.colour} initialRef={params.get('ref') ?? ''} onCancel={() => setComposing(false)}
            onSent={(id) => { setComposing(false); setTab('Open'); setOpenId(id); reload() }} />
            : current ? <Thread thread={current} colour={site.colour} onSent={reload} />
            : <PCard><Empty>Pick a request to read it, or start a new one.</Empty></PCard>}
        </div>
      </div>
    </>
  )
}

function NewRequest({ rows, colour, initialRef, onCancel, onSent }: { rows: RksShipmentRow[]; colour: string; initialRef: string; onCancel: () => void; onSent: (id: string) => void }) {
  const [ref, setRef] = useState(rows.some((r) => r.ref === initialRef) ? initialRef : '')
  const [topic, setTopic] = useState('')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const input = 'mt-1 w-full rounded-[6px] border border-[#CBD5E1] bg-white px-3 py-2 text-[13px]'
  const send = async () => {
    setBusy(true); setErr('')
    try { onSent(await newRksThread(ref, topic, body)) } catch (e) { setErr(e instanceof Error ? e.message : 'Could not send.') } finally { setBusy(false) }
  }
  return (
    <PCard title="New request">
      <label className="block text-[12px] font-medium">Shipment
        <select value={ref} onChange={(e) => setRef(e.target.value)} className={input}>
          <option value="">General question, no shipment</option>
          {rows.map((r) => <option key={r.id} value={r.ref}>{r.ref}{r.customerReference ? ` · ${r.customerReference}` : ''}</option>)}
        </select>
      </label>
      <label className="mt-3 block text-[12px] font-medium">Topic<input value={topic} maxLength={120} onChange={(e) => setTopic(e.target.value)} className={input} placeholder="For example: delivery date" /></label>
      <label className="mt-3 block text-[12px] font-medium">Message<textarea value={body} maxLength={4000} rows={5} onChange={(e) => setBody(e.target.value)} className={input} /></label>
      {err && <p className="mt-3 text-[12px] text-[#B91C1C]" role="alert">{err}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="rounded-[6px] border border-[#E2E8F0] px-3 py-1.5 text-[13px]">Cancel</button>
        <button type="button" disabled={busy || topic.trim().length < 2 || !body.trim()} onClick={() => void send()} className="rounded-[6px] px-3 py-1.5 text-[13px] font-semibold text-white disabled:opacity-50" style={{ background: colour }}>Send</button>
      </div>
    </PCard>
  )
}

function Thread({ thread, colour, onSent }: { thread: RksThread; colour: string; onSent: () => void }) {
  const [msgs, setMsgs] = useState<RksThreadMessage[] | null>(null)
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const load = () => void loadRksThreadMessages(thread.id).then(setMsgs).catch((e: unknown) => { setMsgs([]); setErr(e instanceof Error ? e.message : 'Could not load messages.') })
  useEffect(load, [thread.id])
  const send = async () => {
    setBusy(true); setErr('')
    try { await replyRksThread(thread.id, body); setBody(''); load(); onSent() } catch (e) { setErr(e instanceof Error ? e.message : 'Could not send.') } finally { setBusy(false) }
  }
  return (
    <PCard title={thread.topic} actions={thread.bookingRef ? <Link to={`/shipments/${encodeURIComponent(thread.bookingRef)}`} className={`${MONO} text-[12px]`}>{thread.bookingRef}</Link> : undefined}>
      {!msgs ? <Loading /> : (
        <ul className="flex flex-col gap-3">
          {msgs.map((m) => (
            <li key={m.id} className={`max-w-[85%] rounded-[8px] px-3 py-2 ${m.fromPortal ? 'self-end bg-[#F1F5F9]' : 'self-start border border-[#E2E8F0] bg-white'}`}>
              <p className="text-[11px] text-[#64748B]">{m.authorName} · {day(m.createdAt)}</p>
              <p className="whitespace-pre-wrap text-[13px]">{m.body}</p>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 border-t border-[#EEF2F6] pt-3">
        <textarea value={body} maxLength={4000} rows={3} onChange={(e) => setBody(e.target.value)} aria-label="Your reply" placeholder="Write a reply"
          className="w-full rounded-[6px] border border-[#CBD5E1] bg-white px-3 py-2 text-[13px]" />
        {err && <p className="mt-2 text-[12px] text-[#B91C1C]" role="alert">{err}</p>}
        <div className="mt-2 flex justify-end">
          <button type="button" disabled={busy || !body.trim()} onClick={() => void send()} className="rounded-[6px] px-3 py-1.5 text-[13px] font-semibold text-white disabled:opacity-50" style={{ background: colour }}>Send reply</button>
        </div>
      </div>
    </PCard>
  )
}

// R10 Notifications ---------------------------------------------------------------------------------------------------
type NoticeTab = 'all' | 'unread' | 'shipments' | 'documents' | 'invoices'
function NotificationsPage({ company }: { company: RksHome['companyCode'] }) {
  const site = PORTAL_SITES[company]
  useTab(company, 'Notifications')
  const navigate = useNavigate()
  const [list, setList] = useState<PortalNotice[] | null>(null)
  const [err, setErr] = useState('')
  const [tab, setTab] = useState<NoticeTab>('all')
  const [page, setPage] = useState(0)
  const reload = () => void loadNotices().then(setList).catch((e: unknown) => { setList([]); setErr(e instanceof Error ? e.message : 'Could not load notifications.') })
  useEffect(reload, [])
  if (!list) return <Loading />
  const inTab = (n: PortalNotice, t: NoticeTab) => t === 'all' || (t === 'unread' ? !n.readAt : noticeGroup(n) === t)
  const shown = list.filter((n) => inTab(n, tab))
  const unread = list.filter((n) => !n.readAt)
  const open = (n: PortalNotice) => {
    if (!n.readAt) void markNoticesRead([n.id]).then(reload).catch(() => undefined)
    if (n.link && n.link.startsWith('/') && !n.link.startsWith('//')) navigate(n.link)
  }
  const markAll = () => void markNoticesRead(unread.map((n) => n.id)).then(reload).catch((e: unknown) => setErr(e instanceof Error ? e.message : 'Could not mark as read.'))
  const tabs: { key: NoticeTab; label: string; count?: number }[] = [
    { key: 'all', label: 'All' }, { key: 'unread', label: 'Unread', count: unread.length },
    { key: 'shipments', label: 'Shipments' }, { key: 'documents', label: 'Documents' }, { key: 'invoices', label: 'Invoices' },
  ]
  return (
    <>
      <PageHead title="Notifications" note="Updates about your own shipments."
        actions={unread.length > 0 ? <button type="button" onClick={markAll} className="rounded-[6px] border border-[#E2E8F0] bg-white px-3 py-1.5 text-[12px] font-semibold">Mark all as read</button> : undefined} />
      {err && <Banner colour="#B91C1C" light="#FEE2E2">{err}</Banner>}
      <TabBar colour={site.colour} value={tab} onChange={(k) => { setTab(k); setPage(0) }} tabs={tabs} />
      <PCard pad={false}>
        {shown.length === 0 ? <Empty>Nothing here.</Empty> : (
          <>
            <ul className="divide-y divide-[#EEF2F6]">
              {shown.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((n) => (
                <li key={n.id}>
                  <button type="button" onClick={() => open(n)} className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-[#F8FAFC]">
                    <Bell size={15} aria-hidden className="mt-0.5 shrink-0" style={{ color: site.colour }} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-semibold">{n.title}{!n.readAt && <span className="ml-2 rounded-full px-1.5 py-0.5 text-[10px] font-semibold text-white" style={{ background: site.colour }}>New</span>}</span>
                      {n.body && <span className="block truncate text-[12px] text-[#64748B]">{n.body}</span>}
                    </span>
                    <span className="shrink-0 text-[11px] text-[#64748B]">{day(n.createdAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
            <Pager page={page} total={shown.length} onPage={setPage} />
          </>
        )}
      </PCard>
    </>
  )
}
