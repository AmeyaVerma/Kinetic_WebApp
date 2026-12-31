import { byEta } from '../../../lib/etaOrder'
import { useEffect, useMemo, useState } from 'react'
import { Link, Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom'
import { Boxes, FileText, Home, Receipt, Ship, Stamp, Download, MessageSquare, Bell, Building2 } from 'lucide-react'
import type { AppUser } from '../../../store/useAuthStore'
import { useAuthStore } from '../../../store/useAuthStore'
import { applyPortalTab, PORTAL_SITES } from '../../../lib/portalHost'
import { hostCompanyKind } from '../../../lib/hostCompany'
import { portalStatus, portalBucket, invoiceState, totalsByCurrency, DOC_SLOT_LABEL } from '../../../lib/portalStatus'
import { fetchDownloadUrl, startDownload } from '../../../lib/portalDownload'
import { HblDraftApprovals } from '../../../components/portal/HblDraftApprovals'
import { Loading } from '../../../components/ui/Loading'
import { InHero } from '../../../components/ui/heroSlot'
import { HeroFigures } from '../../../components/ui/rksCards'
import {
  PortalShell, PageHead, PCard, Banner, StatusChip, TabBar, Empty, Pager, PAGE_SIZE, P_TH, P_TD, MONO, ROWS, BTN, BTN_MAIN, LINK, LABEL,
  type PortalMenuItem,
} from '../../../components/portalShell/PortalShell'
import {
  loadRksShipments, loadRksSheet, loadRksShipment, loadRksDocuments, loadRksInvoices, day, money, whole, route, shipmentsCsv,
  isOriginalScan, loadRksReceipts, loadRksStatement, loadRksDetention, boxLine, requestDo, statementExcel, statementPdf,
  type RksHome, type RksShipmentRow, type RksShipmentDetail, type RksDoc, type RksInvoice, type RksReceipt, type RksBox,
} from './rksPortal'
import { InvoiceList } from './PayNow'
import { RequestsPage, NotificationsPage } from '../../../components/portalShell/PortalRequests'
import { DocAsksBanner, DocAsksList } from '../../../components/portalShell/DocAsks'
import { loadDocAsks, notePortal, openAsks, type DocAsk } from '../../../components/portalShell/portalApi'
import { ProfilePage } from '../../../components/portalShell/PortalProfile'
import { CustomerSheet } from './CustomerSheet'
import type { SheetRow } from './sheetRows'
import { AskBooking } from './AskBooking'
import { SendPaper } from './SendPaper'
import { SiPage } from './SiForm'
import { FreeDaysPage } from './FreeDays'
import { blWords, draftName, isSiPaper, shortName } from '../../../components/portalShell/names'
import { PortalTermsGate } from '../../../components/portal/PortalTermsGate'
import { viewingPortal } from '../../../lib/portalView'
import { roleCan } from '../../../lib/portalRoles'

/**
 * The customer portal of RKS and Kinetic (portal pack section 6, screens R02 to R07; docs/RKS_PORTAL_RULES.md, docs/KINETIC_PORTAL_RULES.md).
 * Reads only through SQL 1201/1202. A Kinetic row is a freight shipment or a table booking (`kind`, SQL 3811 and 3821).
 * Requests, Notifications and Company profile are shared with the Kinetic portals (components/portalShell).
 */
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
/** A credit note is already taken off its invoice, so it is never counted. The figures count what is left to pay on an open invoice, and the full amount of a paid one. */
const owing = (invs: RksInvoice[]) => invs.filter((i) => i.docKind !== 'Credit Note').map((i) => (i.paidAt && !i.noPaidDate ? i : { ...i, amount: i.balance }))

interface PortalProps { user: AppUser; home: RksHome; /** "View as customer": Log out closes the view, not the Admin's own session */ onLeave?: () => void }
export function RksPortal(props: PortalProps) {
  return props.home.companyCode === 'kinetic' && !props.home.portalRules ? <NotReady {...props} /> : <Portal {...props} />
}

/** Kinetic before SQL 3830. */
function NotReady({ user, home, onLeave }: PortalProps) {
  const { signOut } = useAuthStore()
  const out = () => (onLeave ? onLeave() : void signOut())
  useTab(home.companyCode, 'Home')
  return (
    <PortalShell company={home.companyCode} portal="customer" partyName={home.partyName} userName={user.name || user.email} menu={[]} onSignOut={out}>
      <PageHead title={`Welcome, ${home.partyName}`} />
      <PCard><div className="flex flex-wrap items-center justify-between gap-3 text-[14px]" data-testid="portal-not-ready">The portal is not ready yet. Please write to us.<button type="button" onClick={out} className={BTN}>Sign out</button></div></PCard>
    </PortalShell>
  )
}

function Portal({ user, home, onLeave }: PortalProps) {
  const { signOut } = useAuthStore()
  const company = home.companyCode
  const kinetic = company === 'kinetic'
  const rules = home.portalRules
  const canWrite = roleCan(home.portalRole, 'requests')
  const [rows, setRows] = useState<RksShipmentRow[] | null>(null)
  const [invoices, setInvoices] = useState<RksInvoice[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    void Promise.all([loadRksShipments(), loadRksInvoices(kinetic)])
      .then(([s, i]) => { if (!cancelled) { setRows(s); setInvoices(i) } })
      .catch((e: unknown) => { if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load your shipments.') })
    return () => { cancelled = true }
  }, [kinetic])

  useEffect(() => { if (rules) notePortal('Signed in') }, [rules])
  // F27 (SQL 3332): an Operations or Viewer login sees no invoices and no amounts; the database sends it none
  const seesMoney = roleCan(home.portalRole, 'accounts')
  const toPay = (invoices ?? []).filter((i) => !i.paidAt && !i.reportedAt && i.docKind !== 'Credit Note').length
  const menu: PortalMenuItem[] = [
    { to: '/', label: 'Home', icon: Home },
    { to: '/shipments', label: 'Shipments', icon: Ship, count: home.active },
    { to: '/hbl-drafts', label: `${draftName(company)}s`, icon: Stamp, count: home.waiting },
    { to: '/documents', label: 'Documents', icon: FileText },
    ...(seesMoney ? [{ to: '/invoices', label: 'Invoices', icon: Receipt, count: toPay }] : []),
    ...(kinetic ? [{ to: '/boxes', label: 'Free days', icon: Boxes }] : []),
    { to: '/requests', label: 'Requests', icon: MessageSquare },
    { to: '/notifications', label: 'Notifications', icon: Bell, place: 'bell' },
    { to: '/profile', label: 'Company profile', icon: Building2, place: 'profile' },
  ]

  const reloadInvoices = () => void loadRksInvoices(kinetic).then(setInvoices).catch(() => undefined)

  return (
    <PortalShell company={company} portal="customer" partyName={home.partyName} userName={user.name || user.email} menu={menu} onSignOut={() => (onLeave ? onLeave() : void signOut())}>
      {kinetic && !viewingPortal() && <PortalTermsGate company="kinetic" />}
      {error && <Banner tone="bad">{error}</Banner>}
      {!rows || !invoices ? (error && kinetic ? null : <Loading />) : (
        <Routes>
          <Route path="/" element={<HomePage home={home} rows={rows} invoices={invoices} />} />
          <Route path="/shipments" element={<ShipmentsPage company={company} rules={rules} canAsk={canWrite || !kinetic} rows={rows} />} />
          <Route path="/shipments/:ref" element={<ShipmentPage company={company} rules={rules} tenantId={home.tenantId} canWrite={canWrite} invoices={seesMoney ? invoices : null} onChanged={reloadInvoices} />} />
          {kinetic && <Route path="/shipments/:ref/si" element={<SiPage company={company} canWrite={canWrite} />} />}
          {kinetic && <Route path="/boxes" element={<FreeDaysPage rows={rows} />} />}
          <Route path="/shipments/:ref/hbl-draft" element={<HblPage company={company} />} />
          <Route path="/hbl-drafts" element={<HblPage company={company} />} />
          <Route path="/documents" element={<DocumentsPage company={company} rules={rules} tenantId={home.tenantId} refs={rows.map((r) => r.ref)} canWrite={canWrite} />} />
          {seesMoney && <Route path="/invoices" element={<InvoicesPage company={company} rules={rules} tenantId={home.tenantId} invoices={invoices} onChanged={reloadInvoices} />} />}
          {rules && <Route path="/ask-booking" element={<AskBooking company={company} tenantId={home.tenantId} canWrite={canWrite} />} />}
          <Route path="/requests" element={<RksRequests company={company} tenantId={home.tenantId} rows={rows} canWrite={canWrite} />} />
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
  const rules = home.portalRules
  // The bookings show as a plain list; the arrival sheet is an option beside it, read when it is first opened
  const [view, setView] = useState<'list' | 'sheet'>('list')
  const [sheet, setSheet] = useState<SheetRow[] | null | undefined>(undefined)
  const [sheetError, setSheetError] = useState('')
  const wantSheet = rules && view === 'sheet'
  useEffect(() => {
    if (!wantSheet) return
    let live = true
    loadRksSheet().then((x) => { if (live) { setSheet(x); setSheetError(x ? '' : 'The arrival sheet cannot be shown just now.') } }).catch((e: unknown) => { if (live) { setSheet(null); setSheetError(e instanceof Error ? e.message : 'Could not load the arrival sheet.') } })
    return () => { live = false }
  }, [wantSheet])
  const moving = byEta(rows, (r) => r.eta).filter((r) => portalBucket(portalStatus(r, home.companyCode)) !== 'delivered' && portalStatus(r, home.companyCode).label !== 'Cancelled').slice(0, 6)
  const waiting = rows.filter((r) => r.hblDraftWaiting)
  const owed = totalsByCurrency(owing(invoices), today())
  return (
    <>
      <PageHead title={`Welcome, ${home.partyName}`} note={`Your shipments with ${site.name}`} />
      <InHero>
        <HeroFigures testId="portal-figures" items={[
          { label: 'Active shipments', value: home.active, to: '/shipments' },
          { label: 'Waiting for you', value: home.waiting, to: '/hbl-drafts' },
          { label: 'Arriving this week', value: home.arrivingWeek, to: '/shipments' },
          ...(roleCan(home.portalRole, 'accounts') ? [{ label: 'To pay', ...moneyFigure(owed, 'outstanding'), ...overdueNote(owed), to: '/invoices' }] : []),
        ]} />
      </InHero>
      {waiting[0] && (
        <Banner action={<Link to={`/shipments/${encodeURIComponent(waiting[0].ref)}/hbl-draft`} className={BTN_MAIN}>Review {draftName(home.companyCode)}</Link>}>
          The {draftName(home.companyCode)} for {waiting[0].ref} is waiting for your approval.
        </Banner>
      )}
      {rules && <TabBar tabs={[{ key: 'list', label: 'Bookings' }, { key: 'sheet', label: 'Arrival sheet' }]} value={view} onChange={setView} />}
      {view === 'sheet' && sheetError && <Banner tone="bad">{sheetError}</Banner>}
      {view === 'sheet' ? sheet === undefined ? <Loading /> : sheet && <CustomerSheet company={home.companyCode} sheet={sheet} rows={rows} invoices={roleCan(home.portalRole, 'accounts') ? invoices : null} today={today()} /> : (
        <PCard title="Shipments on the move" actions={<Link to="/shipments" className={LINK}>See all</Link>} pad={false}>
          {moving.length === 0 ? <Empty>Nothing is moving right now.</Empty> : <ShipmentTable company={home.companyCode} rows={moving} compact />}
        </PCard>
      )}
    </>
  )
}

type Totals = ReturnType<typeof totalsByCurrency>
/** One figure for the banner: rupees first, any other currency named under it. Dollars are never added to rupees. */
function moneyFigure(t: Totals, key: keyof Totals[number]['c']): { value: string; note?: string } {
  const has = t.filter((x) => x.c[key] > 0)
  if (!has.length) return { value: whole(0, t[0]?.currency ?? 'INR') }
  return { value: whole(has[0].c[key], has[0].currency), note: has.length > 1 ? `+ ${has.slice(1).map((x) => money(x.c[key], x.currency)).join(', ')}` : undefined }
}
function overdueNote(t: Totals): { note?: string; tone?: 'danger' } {
  const late = t.filter((x) => x.c.overdue > 0)
  const both = moneyFigure(t, 'outstanding').note
  return late.length ? { note: [both, `${late.map((x) => whole(x.c.overdue, x.currency)).join(', ')} overdue`].filter(Boolean).join(' · '), tone: 'danger' } : { note: both }
}

// R03 Shipments -------------------------------------------------------------------------------------------------------
type ShipTab = 'all' | 'active' | 'arriving' | 'delivered'
const MODE_FILTERS = ['Import', 'Export', 'Sea FCL', 'Sea LCL', 'Air'] as const
const KL_FILTERS = ['Import', 'Export', 'NVOCC', 'Sea FCL', 'Sea LCL', 'Air'] as const

function ShipmentsPage({ company, rules, canAsk, rows }: { company: RksHome['companyCode']; rules: boolean; /** false: this login cannot send anything */ canAsk: boolean; rows: RksShipmentRow[] }) {
  useTab(company, 'Shipments')
  const [tab, setTab] = useState<ShipTab>('all')
  const [q, setQ] = useState('')
  const [filters, setFilters] = useState<string[]>([])
  const [page, setPage] = useState(0)
  const withStatus = useMemo(() => byEta(rows, (r) => r.eta).map((r) => ({ r, st: portalStatus(r, company) })), [rows, company])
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
          {/* rule 13: a form; it reaches staff as a request */}
          {canAsk && <Link to={rules ? '/ask-booking' : `/requests?topic=${encodeURIComponent('Booking request')}`} className={BTN_MAIN}>Ask for a booking</Link>}
          <button type="button" onClick={exportCsv} className={BTN}>Export list</button>
        </div>} />
      <TabBar value={tab} onChange={(t) => { setTab(t); setPage(0) }}
        tabs={(['all', 'active', 'arriving', 'delivered'] as ShipTab[]).map((k) => ({ key: k, label: k[0].toUpperCase() + k.slice(1), count: count(k) }))} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input value={q} onChange={(e) => { setQ(e.target.value); setPage(0) }} placeholder={blWords(company, 'Search booking, HBL or your reference')}
          className="ops-input w-full max-w-[320px]" aria-label="Search shipments" />
        {(company === 'kinetic' ? KL_FILTERS : MODE_FILTERS).map((f) => {
          const on = filters.includes(f)
          return (
            <button key={f} type="button" aria-pressed={on} onClick={() => { setFilters(on ? filters.filter((x) => x !== f) : [...filters, f]); setPage(0) }}
              className={`ops-btn ${on ? 'ops-btn-primary' : ''}`}>{f}</button>
          )
        })}
      </div>
      <PCard pad={false}>
        {shown.length === 0 ? <Empty>{rules && q.trim().length >= 5 ? <OpenOld no={q.trim().toUpperCase()} /> : 'No shipments match.'}</Empty> : (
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
      <div className="hidden md:block"><table className="w-full">
        <thead className="bg-surface-head"><tr>
          <th className={P_TH}>Booking</th>{!compact && <th className={P_TH}>Your ref</th>}<th className={P_TH}>Route</th><th className={P_TH}>Mode</th>
          <th className={P_TH}>Status</th>{!compact && <th className={P_TH}>ETD</th>}<th className={P_TH}>ETA</th>
        </tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="cursor-pointer border-t border-row-line hover:bg-surface-head" onClick={() => open(r.ref)}>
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
      </table></div>
      {/* Phone: cards */}
      <ul className="divide-y divide-row-line md:hidden">
        {rows.map((r) => (
          <li key={r.id}>
            <Link to={`/shipments/${encodeURIComponent(r.ref)}`} className="block px-5 py-3">
              <div className="flex items-center justify-between gap-2"><span className={`${MONO} font-semibold`}>{r.ref}</span><StatusChip status={portalStatus(r, company)} /></div>
              <p className="mt-1 text-[13px] text-text-muted">{route(r)} · {r.mode} · ETA {day(r.eta)}</p>
            </Link>
          </li>
        ))}
      </ul>
    </>
  )
}

// R04 Shipment detail -------------------------------------------------------------------------------------------------
/** invoices null: this login sees no money. */
function ShipmentPage({ company, rules, tenantId, canWrite, invoices, onChanged }: { company: RksHome['companyCode']; rules: boolean; tenantId: string; canWrite: boolean; invoices: RksInvoice[] | null; onChanged: () => void }) {
  const { ref = '' } = useParams()
  const kinetic = company === 'kinetic'
  const draft = draftName(company)
  useTab(company, ref)
  const [d, setD] = useState<RksShipmentDetail | null | undefined>(undefined)
  const [err, setErr] = useState('')
  const [boxes, setBoxes] = useState<RksBox[]>([])
  const [si, setSi] = useState<DocAsk | null>(null)
  const [doState, setDoState] = useState<{ busy?: boolean; error?: string }>({})
  useEffect(() => {
    let cancelled = false
    void loadRksShipment(ref).then((x) => { if (!cancelled) setD(x); if (x && rules) notePortal('Opened shipment', x.ref) }).catch((e: unknown) => { if (!cancelled) { setErr(e instanceof Error ? e.message : 'Could not load the shipment.'); setD(null) } })
    // SQL 1620: detention running per box (import sea FCL). Missing before 1620 is applied: the boxes simply show no line.
    void loadRksDetention().then((all) => { if (!cancelled) setBoxes(all.filter((b) => b.ref === ref)) }).catch(() => undefined)
    if (kinetic) void loadDocAsks().then((all) => { if (!cancelled) setSi(all.find((a) => a.ref === ref && isSiPaper(a.docType)) ?? null) }).catch(() => undefined)
    return () => { cancelled = true }
  }, [ref, rules, kinetic])
  if (d === undefined) return <Loading />
  if (!d) return <><PageHead title={ref} back={BACK} /><PCard><Empty>{err || 'That shipment was not found.'}</Empty></PCard></>
  const st = portalStatus(d, company)
  const mine = invoices?.filter((i) => i.bookingRef === d.ref)
  const askDo = async () => {
    setDoState({ busy: true })
    try { await requestDo(d.ref); setD({ ...d, canRequestDo: false, doRequested: true }); setDoState({}) } catch (e) { setDoState({ error: e instanceof Error ? e.message : 'Could not send the request.' }) }
  }
  const siPath = `/shipments/${encodeURIComponent(d.ref)}/si`
  // once the BL is issued a change is a message, as the database says too (SQL 3822)
  const siOpen = kinetic && canWrite && d.canSendSi && portalBucket(st) !== 'delivered' && portalBucket(st) !== 'other'
  const import_ = (d.direction ?? '').toLowerCase() === 'import'
  const facts: [string, string | null][] = [
    ['Shipper', d.shipper], ['Consignee', d.consignee], ['Notify party', d.notifyParty],
    ['Port of loading', d.portOfLoading || d.origin], ['Port of discharge', d.destination], ['Final destination', d.fpod],
    ['Shipping line', d.lineName], ['Vessel and voyage', [d.vesselName, d.voyageNo].filter(Boolean).join(' / ') || null], [blWords(company, 'HBL number'), d.hblNo],
    ['Commodity', d.commodity], ['Packages', [d.packages, d.packageType].filter(Boolean).join(' ') || null],
    ['Gross weight (kg)', d.grossWeightKg], ['ETD', day(d.etd)], ['ETA', day(d.eta)],
    // a Kinetic table booking has them per container
    ...(d.kind === 'nvocc' && !d.freeDays ? [] : [['Free days', d.freeDays ? String(d.freeDays) : null], ['Free until', d.freeUntil ? day(d.freeUntil) : null]] as [string, string | null][]),
  ]
  return (
    <>
      <PageHead title={d.ref} back={BACK} note={`${d.direction ? d.direction + ' · ' : ''}${d.mode} · ${route(d)}${d.customerReference ? ' · Your ref ' + d.customerReference : ''}`}
        actions={<div className="flex flex-wrap items-center gap-2"><StatusChip status={st} />
          {d.canRequestDo && canWrite && <button type="button" disabled={doState.busy} onClick={() => void askDo()} className={BTN_MAIN}>{doState.busy ? 'Sending…' : 'Request DO'}</button>}
          {siOpen && <Link to={siPath} className={BTN}>{si?.status === 'Sent' ? 'SI sent' : 'Send SI'}</Link>}
          {(canWrite || !kinetic) && <Link to={`/requests?ref=${encodeURIComponent(d.ref)}`} className={BTN}>Message {shortName(company)}</Link>}</div>} />
      {doState.error && <Banner tone="bad">{doState.error}</Banner>}
      {d.doRequested && <Banner>DO requested. {shortName(company)} will send it here.</Banner>}
      {siOpen && si?.status === 'Open' && si.form && <Banner tone="warn" action={<Link to={siPath} className={BTN_MAIN}>Open the SI</Link>}>Your SI needs a change.</Banner>}
      {d.hblDraftWaiting && (
        <Banner action={<Link to={`/shipments/${encodeURIComponent(d.ref)}/hbl-draft`} className={BTN_MAIN}>Review {draft}</Link>}>
          The {draft} is waiting for your approval.
        </Banner>
      )}
      {(rules ? d.documents.some((x) => x.slot === 'DO') : d.doIssued) && import_ && <Banner tone="ok">The delivery order is ready. {kinetic ? 'Download it under Documents.' : 'Your CHA can collect it from us.'}</Banner>}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
        {mine && <PCard title="Invoices" pad={false}><InvoiceList invoices={mine} tenantId={tenantId} companyShort={shortName(company)} onChanged={onChanged} empty="No invoices for this shipment yet." /></PCard>}
        <PCard title="Shipment details">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
            {facts.map(([k, v]) => (
              <div key={k}><dt className="text-fs-caption uppercase tracking-wide text-text-muted">{k}</dt><dd className={`text-[13px] ${kinetic ? 'whitespace-pre-line' : ''}`}>{v || '—'}</dd></div>
            ))}
          </dl>
        </PCard>
        </div>
        <div className="flex flex-col gap-4">
          <PCard title="Containers" pad={false}>
            {d.containers.length === 0 ? <Empty>No containers listed yet.</Empty> : (
              <ul className={ROWS}>
                {d.containers.map((c, i) => {
                  const box = boxes.find((b) => b.containerNo === c.containerNo)
                  const line = box ? boxLine(box, kinetic ? { export: !import_ } : undefined) : null
                  const tone = line?.tone === 'bad' ? 'text-danger' : line?.tone === 'warn' ? 'text-warning' : line?.tone === 'ok' ? 'text-success' : 'text-text-muted'
                  return (
                    <li key={`${c.containerNo}-${i}`} className="px-5 py-3">
                      <p className={`${MONO} font-semibold`}>{c.containerNo}</p>
                      <p className="text-[13px] text-text-muted">{[c.sizeType, c.sealNo ? `Seal ${c.sealNo}` : null].filter(Boolean).join(' · ') || '—'}</p>
                      {line && <p className={`mt-0.5 text-[13px] font-medium ${tone}`}>{line.text}</p>}
                    </li>
                  )
                })}
              </ul>
            )}
          </PCard>
          <PCard title="Documents" pad={false}><DocList company={company} docs={d.documents} at={d.ref} /></PCard>
          {rules && canWrite && <SendPaper company={company} key={d.ref} tenantId={tenantId} fixedRef={d.ref} onSent={() => undefined} />}
        </div>
      </div>
    </>
  )
}

const BACK = { to: '/shipments', label: '← Shipments' }

// R05 HBL drafts: the existing W3 approvals (rks_portal_hbl_drafts / rks_portal_decide_hbl_draft) inside the new frame.
function HblPage({ company }: { company: RksHome['companyCode'] }) {
  const draft = draftName(company)
  useTab(company, `${draft}s`)
  return (
    <>
      <PageHead title={`${draft}s`} note={`Approve the draft, or tell us what should change. Once the ${draft.replace(' draft', '')} is issued it cannot be changed here.`} />
      <HblDraftApprovals draft={draft} />
    </>
  )
}

// R06 Documents -------------------------------------------------------------------------------------------------------
function DocumentsPage({ company, rules, tenantId, refs, canWrite }: { company: RksHome['companyCode']; rules: boolean; tenantId: string; refs: string[]; canWrite: boolean }) {
  useTab(company, 'Documents')
  const [docs, setDocs] = useState<RksDoc[] | null>(null)
  const [err, setErr] = useState('')
  const [type, setType] = useState('')
  const [page, setPage] = useState(0)
  const [asks, setAsks] = useState<DocAsk[]>([])
  const [view, setView] = useState<'published' | 'asked'>('published')
  useEffect(() => { void loadRksDocuments().then(setDocs).catch((e: unknown) => { setErr(e instanceof Error ? e.message : 'Could not load documents.'); setDocs([]) }) }, [])
  const loadAsks = () => void loadDocAsks().then(setAsks).catch((e: unknown) => setErr(e instanceof Error ? e.message : 'Could not load what is asked from you.'))
  useEffect(loadAsks, [])
  if (!docs) return <Loading />
  const types = [...new Set(docs.map((d) => d.slot))]
  const shown = docs.filter((d) => !type || d.slot === type)
  return (
    <>
      <PageHead title="Documents" note="Everything we have published to you, and what we have asked you for." />
      {err && <Banner tone="bad">{err}</Banner>}
      <DocAsksBanner company={company} asks={asks} onShow={view === 'asked' ? undefined : () => setView('asked')} />
      <TabBar value={view} onChange={setView} tabs={[{ key: 'published', label: 'Published', count: docs.length }, { key: 'asked', label: rules ? 'From you' : 'Asked from you', count: openAsks(asks).length }]} />
      {view === 'asked' ? <div className={rules && canWrite ? 'grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]' : ''}><DocAsksList asks={asks} threadPath="/requests" canWrite={canWrite || company !== 'kinetic'} siPath={company === 'kinetic' && canWrite ? (r) => `/shipments/${encodeURIComponent(r)}/si` : undefined} />{rules && canWrite && <SendPaper company={company} tenantId={tenantId} refs={refs} onSent={loadAsks} />}</div> : <>
      {types.length > 1 && (
        <select value={type} onChange={(e) => { setType(e.target.value); setPage(0) }} className="ops-input mb-3" aria-label="Document type">
          <option value="">All types</option>
          {types.map((t) => <option key={t} value={t}>{blWords(company, DOC_SLOT_LABEL[t] ?? t)}</option>)}
        </select>
      )}
      <PCard pad={false}>
        <DocList company={company} docs={shown.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)} withBooking />
        <Pager page={page} total={shown.length} onPage={setPage} />
      </PCard>
      </>}
    </>
  )
}

function DocList({ company, docs, withBooking, at }: { company: RksHome['companyCode']; docs: RksDoc[]; withBooking?: boolean; at?: string }) {
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const get = async (id: string) => {
    setBusy(id); setErr('')
    try { startDownload(await fetchDownloadUrl({ ff_doc_file_id: id })); const d = docs.find((x) => x.id === id); notePortal('Downloaded', d ? `${blWords(company, DOC_SLOT_LABEL[d.slot] ?? d.slot)}${d.bookingRef || at ? ` · ${d.bookingRef || at}` : ''}` : null) } catch (e) { setErr(e instanceof Error ? e.message : 'Could not download.') } finally { setBusy('') }
  }
  if (docs.length === 0) return <Empty>No documents yet.</Empty>
  return (
    <>
      {err && <p className="px-4 pt-3 text-[13px] text-danger" role="alert">{err}</p>}
      <ul className={ROWS}>
        {docs.map((d) => (
          <li key={d.id} className="flex items-center gap-3 px-5 py-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium">{blWords(company, DOC_SLOT_LABEL[d.slot] ?? d.slot)}{d.version > 1 ? ` · v${d.version}` : ''}</p>
              <p className="truncate text-fs-caption text-text-muted">{withBooking && d.bookingRef ? <span className={MONO}>{d.bookingRef} · </span> : null}{d.fileName} · {day(d.publishedAt)}</p>
              {isOriginalScan(d) && <p className="text-[13px] text-text-2">Scan copy. Please collect the original BL from our office.</p>}
            </div>
            <button type="button" disabled={busy === d.id} onClick={() => void get(d.id)} className={BTN}>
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
/** Rule 9: older closed shipments are not in the list; they open by our booking number. */
function OpenOld({ no }: { no: string }) {
  const [state, setState] = useState<'' | 'busy' | 'no'>('')
  const go = useNavigate()
  useEffect(() => setState(''), [no])
  const open = async () => { setState('busy'); const d = await loadRksShipment(no).catch(() => null); if (d) void go(`/shipments/${encodeURIComponent(d.ref)}`); else setState('no') }
  return <span className="inline-flex flex-col items-center gap-2">
    <span>{state === 'no' ? `No shipment of yours has the number ${no}.` : 'Not in this list. Older closed shipments open by our booking number.'}</span>
    {state !== 'no' && <button type="button" className={BTN} disabled={state === 'busy'} onClick={() => void open()} data-testid="open-old">{state === 'busy' ? 'Looking…' : `Find ${no}`}</button>}
  </span>
}

function InvoicesPage({ company, rules, tenantId, invoices, onChanged }: { company: RksHome['companyCode']; rules: boolean; tenantId: string; invoices: RksInvoice[]; onChanged: () => void }) {
  useTab(company, 'Invoices')
  const t = today()
  const [tab, setTab] = useState<InvTab>('due')
  const [receipts, setReceipts] = useState<RksReceipt[] | null>(null)
  useEffect(() => { void loadRksReceipts().then(setReceipts, () => setReceipts(null)) }, [invoices])
  const c = totalsByCurrency(owing(invoices), t)
  const bucket = (i: RksInvoice): InvTab => { if (i.docKind === 'Credit Note') return 'paid'; const st = invoiceState(i, t); return st === 'paid' ? 'paid' : st === 'sent' ? 'sent' : 'due' }
  const shown = invoices.filter((i) => bucket(i) === tab)
  return (
    <>
      <PageHead title="Invoices and payments" note="Pay one invoice, or tick several and pay them together. We mark an invoice paid once the money reaches our bank." />
      <InHero>
        <HeroFigures testId="portal-money" items={[
          { label: 'Outstanding', ...moneyFigure(c, 'outstanding'), onClick: () => setTab('due') },
          { label: 'Due this week', ...moneyFigure(c, 'dueWeek'), onClick: () => setTab('due') },
          { label: 'Overdue', ...moneyFigure(c, 'overdue'), onClick: () => setTab('due') },
          { label: 'Paid this month', ...moneyFigure(c, 'paidMonth'), onClick: () => setTab('paid') },
        ]} />
      </InHero>
      <TabBar value={tab} onChange={setTab}
        tabs={[{ key: 'due', label: 'To pay', count: invoices.filter((i) => bucket(i) === 'due').length }, { key: 'sent', label: 'Payment sent', count: invoices.filter((i) => bucket(i) === 'sent').length }, { key: 'paid', label: 'Paid', count: invoices.filter((i) => bucket(i) === 'paid').length }, ...(receipts || tab === 'receipts' ? [{ key: 'receipts' as const, label: 'Receipts', count: receipts?.length ?? 0 }] : [])]} />
      {tab === 'receipts' ? (
        <PCard pad={false}>
          {!receipts ? <Empty>The receipts could not be read just now. Reload the page.</Empty> : receipts.length === 0 ? <Empty>No payments recorded yet.</Empty> : (
            <ul className={ROWS}>
              {receipts.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                  <div className="min-w-0 flex-1 max-sm:basis-full">
                    <p className="text-[13px] font-semibold">{r.receiptNo ? <><span className={MONO}>{r.receiptNo}</span> · </> : null}Payment for <span className={MONO}>{r.invoiceNo ?? 'invoice'}</span></p>
                    <p className="text-[13px] text-text-muted">{day(r.receivedOn)}{r.bookingRef ? <> · <span className={MONO}>{r.bookingRef}</span></> : null}{r.mode ? ` · ${r.mode}` : ''}{r.reference ? ` · ${r.reference}` : ''}{r.tdsAmount ? ` · TDS ${money(r.tdsAmount, r.currency)}` : ''}</p>
                  </div>
                  <p className="text-[14px] font-semibold tabular-nums">{money(r.amount, r.currency)}</p>
                </li>
              ))}
            </ul>
          )}
        </PCard>
      ) : (
        <PCard pad={false}>
          <InvoiceList key={tab} invoices={shown} tenantId={tenantId} companyShort={shortName(company)} onChanged={onChanged} withBooking empty="No invoices here." />
        </PCard>
      )}
      {rules
        ? <p className="mt-5 text-[13px] text-text-muted">Need a statement of account? <Link to={`/requests?topic=${encodeURIComponent('Statement of account')}`} className="font-medium text-link hover:underline">Ask {shortName(company)} for it</Link></p>
        : company !== 'rks' && <StatementCard />}
    </>
  )
}

/** Features 19 Dec, section 4 (open point settled: yes, PDF and Excel). Published invoices, payments, TDS and advances, in INR.
    Not at RKS: hidden for every customer login until the owner decides (26 Dec); the database refuses it too (SQL 3735). */
function StatementCard() {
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
  const input = 'mt-1 ops-input'
  return (
    <div className="mt-5"><PCard title="Statement of account">
      <p className="mb-3 text-[13px] text-text-muted">Every invoice we have sent you, with payments and TDS, and the balance in rupees.</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className={LABEL}>From<input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className={`block ${input}`} /></label>
        <label className={LABEL}>To<input type="date" value={to} min={from} max={t} onChange={(e) => setTo(e.target.value)} className={`block ${input}`} /></label>
        <button type="button" disabled={!!busy || !from || !to} onClick={() => void get('pdf')} className={BTN_MAIN}>{busy === 'pdf' ? 'Preparing…' : 'Download PDF'}</button>
        <button type="button" disabled={!!busy || !from || !to} onClick={() => void get('xlsx')} className={BTN}>{busy === 'xlsx' ? 'Preparing…' : 'Download Excel'}</button>
      </div>
      {err && <p className="mt-2 text-[13px] text-danger" role="alert">{err}</p>}
    </PCard></div>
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
  if (viewingPortal()) return <><PageHead title="Notifications" /><PCard><Empty>The customer's own notifications are not shown in this view.</Empty></PCard></>
  return <NotificationsPage />
}
// R09 Company profile and KYC (shared with the Kinetic portals) --------------------------------------------------------
function RksProfile({ company, tenantId }: { company: RksHome['companyCode']; tenantId: string }) {
  useTab(company, 'Company profile')
  return <ProfilePage company={company} tenantId={tenantId} savedParties={company === 'kinetic'} />
}
