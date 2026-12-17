import { useAccess, moduleOpenByTicks } from './lib/access'
import { useIdleSignOut } from './lib/useIdleSignOut'
import { OtpGate } from './components/auth/OtpGate'
import { DataUseGate } from './components/auth/DataUseGate'
import { BrowserRouter, Routes, Route, Navigate, useLocation, useSearchParams } from 'react-router-dom'
import { NewVersionWatch } from './lib/appVersion'
import { lazy, useEffect, type ReactNode } from 'react'
import { Layout } from './components/layout/Layout'
const MnrTrackingPage = lazy(() => import('./pages/MnrTrackingPage').then((m) => ({ default: m.MnrTrackingPage })))
const FleetPage = lazy(() => import('./pages/kinetic/FleetPage').then((m) => ({ default: m.FleetPage })))
const BoxBalancePage = lazy(() => import('./pages/kinetic/BoxBalancePage').then((m) => ({ default: m.BoxBalancePage })))
const BoxPage = lazy(() => import('./pages/kinetic/BoxPage').then((m) => ({ default: m.BoxPage })))
const DepotMovesPage = lazy(() => import('./pages/kinetic/DepotMovesPage').then((m) => ({ default: m.DepotMovesPage })))
const DndPage = lazy(() => import('./pages/kinetic/DndPage').then((m) => ({ default: m.DndPage })))
const BlManifestPage = lazy(() => import('./pages/kinetic/BlManifestPage').then((m) => ({ default: m.BlManifestPage })))
const DoDeskPage = lazy(() => import('./pages/kinetic/DoDeskPage').then((m) => ({ default: m.DoDeskPage })))
const HelpPage = lazy(() => import('./pages/HelpPage').then((m) => ({ default: m.HelpPage })))
const HelpTopicPage = lazy(() => import('./pages/HelpPage').then((m) => ({ default: m.HelpTopicPage })))
const PersonalPage = lazy(() => import('./pages/PersonalPage').then((m) => ({ default: m.PersonalPage })))
const MyRequestsPage = lazy(() => import('./pages/MyRequestsPage').then((m) => ({ default: m.MyRequestsPage })))
const AdminDatabasePage = lazy(() => import('./pages/AdminDatabasePage').then((m) => ({ default: m.AdminDatabasePage })))
const FinanceSection = lazy(() => import('./components/finance/section/FinancePage').then((m) => ({ default: m.FinanceSection })))
const ReportsPage = lazy(() => import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage })))
const PayablesPage = lazy(() => import('./pages/PayablesPage').then((m) => ({ default: m.PayablesPage })))
const AccountsPage = lazy(() => import('./pages/AccountsPage').then((m) => ({ default: m.AccountsPage })))
const AgeingPage = lazy(() => import('./pages/AgeingPage').then((m) => ({ default: m.AgeingPage })))
const MailInboxPage = lazy(() => import('./pages/MailInboxPage').then((m) => ({ default: m.MailInboxPage })))
const PortalRequestsPage = lazy(() => import('./pages/rks/PortalRequestsPage').then((m) => ({ default: m.PortalRequestsPage })))
const DetentionPage = lazy(() => import('./pages/DetentionPage').then((m) => ({ default: m.DetentionPage })))
const NvoccPage = lazy(() => import('./pages/NvoccPage').then((m) => ({ default: m.NvoccPage })))
const BookingDetailPage = lazy(() => import('./pages/BookingDetailPage').then((m) => ({ default: m.BookingDetailPage })))
const SafetyPage = lazy(() => import('./pages/admin/SafetyPage').then((m) => ({ default: m.SafetyPage })))
const ApprovalsPage = lazy(() => import('./pages/ApprovalsPage').then((m) => ({ default: m.ApprovalsPage })))
const MnrPage = lazy(() => import('./pages/kinetic/MnrPage').then((m) => ({ default: m.MnrPage })))
const AgreementsPage = lazy(() => import('./pages/kinetic/AgreementsPage').then((m) => ({ default: m.AgreementsPage })))
const SettlementListPage = lazy(() => import('./pages/kinetic/SettlementPage').then((m) => ({ default: m.SettlementListPage })))
const SettlementDetailPage = lazy(() => import('./pages/kinetic/SettlementPage').then((m) => ({ default: m.SettlementDetailPage })))
const ContainerPositionReportPage = lazy(() => import('./pages/mnr/ContainerPositionReportPage').then((m) => ({ default: m.ContainerPositionReportPage })))
const FreightPage = lazy(() => import('./pages/FreightPage').then((m) => ({ default: m.FreightPage })))
const FfDetailPage = lazy(() => import('./pages/FfDetailPage').then((m) => ({ default: m.FfDetailPage })))
const CustomersPage = lazy(() => import('./pages/CustomersPage').then((m) => ({ default: m.CustomersPage })))
const BanksMasterPage = lazy(() => import('./pages/master/SimpleMastersPage').then((m) => ({ default: m.BanksMasterPage })))
const PaymentTermsMasterPage = lazy(() => import('./pages/master/SimpleMastersPage').then((m) => ({ default: m.PaymentTermsMasterPage })))
const IncotermsMasterPage = lazy(() => import('./pages/master/SimpleMastersPage').then((m) => ({ default: m.IncotermsMasterPage })))
const PartyMergePage = lazy(() => import('./pages/master/PartyMergePage').then((m) => ({ default: m.PartyMergePage })))
const MasterDataPage = lazy(() => import('./pages/MasterDataPage').then((m) => ({ default: m.MasterDataPage })))
const PartiesMasterPage = lazy(() => import('./pages/master/PartiesMasterPage').then((m) => ({ default: m.PartiesMasterPage })))
const AddPartyPage = lazy(() => import('./pages/master/AddPartyPage').then((m) => ({ default: m.AddPartyPage })))
const ImportPage = lazy(() => import('./pages/master/ImportPage').then((m) => ({ default: m.ImportPage })))
const PartyDetailPage = lazy(() => import('./pages/master/PartyDetailPage').then((m) => ({ default: m.PartyDetailPage })))
const VendorsHubPage = lazy(() => import('./pages/master/VendorsHubPage').then((m) => ({ default: m.VendorsHubPage })))
const AgentsMasterPage = lazy(() => import('./pages/master/AgentsMasterPage').then((m) => ({ default: m.AgentsMasterPage })))
const CfsMasterPage = lazy(() => import('./pages/master/CfsMasterPage').then((m) => ({ default: m.CfsMasterPage })))
const EmptyYardsGroupPage = lazy(() => import('./pages/master/EmptyYardsGroupPage').then((m) => ({ default: m.EmptyYardsGroupPage })))
const HsCodesMasterPage = lazy(() => import('./pages/master/HsCodesMasterPage').then((m) => ({ default: m.HsCodesMasterPage })))
const DocumentFeesMasterPage = lazy(() => import('./pages/master/DocumentFeesMasterPage').then((m) => ({ default: m.DocumentFeesMasterPage })))
const RequestsPage = lazy(() => import('./pages/RequestsPage').then((m) => ({ default: m.RequestsPage })))
const VesselsMasterPage = lazy(() => import('./pages/master/VesselsMasterPage').then((m) => ({ default: m.VesselsMasterPage })))
const VesselDetailPage = lazy(() => import('./pages/master/VesselDetailPage').then((m) => ({ default: m.VesselDetailPage })))
const AddVesselPage = lazy(() => import('./pages/master/AddVesselPage').then((m) => ({ default: m.AddVesselPage })))
const ContainersHubPage = lazy(() => import('./pages/master/ContainersHubPage').then((m) => ({ default: m.ContainersHubPage })))
const ContainersMasterPage = lazy(() => import('./pages/master/ContainersMasterPage').then((m) => ({ default: m.ContainersMasterPage })))
const ContainerDetailPage = lazy(() => import('./pages/master/ContainerDetailPage').then((m) => ({ default: m.ContainerDetailPage })))
const EmptyDepotsMasterPage = lazy(() => import('./pages/master/EmptyDepotsMasterPage').then((m) => ({ default: m.EmptyDepotsMasterPage })))
const AddEmptyDepotPage = lazy(() => import('./pages/master/AddEmptyDepotPage').then((m) => ({ default: m.AddEmptyDepotPage })))
const EmptyDepotDetailPage = lazy(() => import('./pages/master/EmptyDepotDetailPage').then((m) => ({ default: m.EmptyDepotDetailPage })))
const PortsHubPage = lazy(() => import('./pages/master/PortsHubPage').then((m) => ({ default: m.PortsHubPage })))
const MiscellaneousHubPage = lazy(() => import('./pages/master/MiscellaneousHubPage').then((m) => ({ default: m.MiscellaneousHubPage })))
const SurveyorsMasterPage = lazy(() => import('./pages/master/SurveyorsMasterPage').then((m) => ({ default: m.SurveyorsMasterPage })))
const ChasMasterPage = lazy(() => import('./pages/master/ChasMasterPage').then((m) => ({ default: m.ChasMasterPage })))
const PackageTypesMasterPage = lazy(() => import('./pages/master/PackageTypesMasterPage').then((m) => ({ default: m.PackageTypesMasterPage })))
const UnitsOfMeasurementMasterPage = lazy(() => import('./pages/master/UnitsOfMeasurementMasterPage').then((m) => ({ default: m.UnitsOfMeasurementMasterPage })))
const LifecycleStepsMasterPage = lazy(() => import('./pages/master/LifecycleStepsMasterPage').then((m) => ({ default: m.LifecycleStepsMasterPage })))
const LinesMasterPage = lazy(() => import('./pages/master/LinesMasterPage').then((m) => ({ default: m.LinesMasterPage })))
const InvoiceItemsMasterPage = lazy(() => import('./pages/master/InvoiceItemsMasterPage').then((m) => ({ default: m.InvoiceItemsMasterPage })))
const CurrenciesMasterPage = lazy(() => import('./pages/master/CurrenciesMasterPage').then((m) => ({ default: m.CurrenciesMasterPage })))
const SeaPortsMasterPage = lazy(() => import('./pages/master/SeaPortsMasterPage').then((m) => ({ default: m.SeaPortsMasterPage })))
const AddSeaPortPage = lazy(() => import('./pages/master/AddSeaPortPage').then((m) => ({ default: m.AddSeaPortPage })))
const SeaPortDetailPage = lazy(() => import('./pages/master/SeaPortDetailPage').then((m) => ({ default: m.SeaPortDetailPage })))
const IcdsMasterPage = lazy(() => import('./pages/master/IcdsMasterPage').then((m) => ({ default: m.IcdsMasterPage })))
const AddIcdPage = lazy(() => import('./pages/master/AddIcdPage').then((m) => ({ default: m.AddIcdPage })))
const IcdDetailPage = lazy(() => import('./pages/master/IcdDetailPage').then((m) => ({ default: m.IcdDetailPage })))
const AirPortsMasterPage = lazy(() => import('./pages/master/AirPortsMasterPage').then((m) => ({ default: m.AirPortsMasterPage })))
const AddAirPortPage = lazy(() => import('./pages/master/AddAirPortPage').then((m) => ({ default: m.AddAirPortPage })))
const AirPortDetailPage = lazy(() => import('./pages/master/AirPortDetailPage').then((m) => ({ default: m.AirPortDetailPage })))
const AgentsPage = lazy(() => import('./pages/AgentsPage').then((m) => ({ default: m.AgentsPage })))
const HrPage = lazy(() => import('./pages/HrPage').then((m) => ({ default: m.HrPage })))
import { LoginPage } from './pages/LoginPage'
import { ResetPasswordPage } from './pages/ResetPasswordPage'
import { CompanyPickerPage } from './pages/CompanyPickerPage'
import { isRootHost, rootPickerOn } from './lib/portalHost'
const QuotationsPage = lazy(() => import('./pages/QuotationsPage').then((m) => ({ default: m.QuotationsPage })))
const RksAgentsPage = lazy(() => import('./pages/RksAgentsPage').then((m) => ({ default: m.RksAgentsPage })))
const RksAgentPage = lazy(() => import('./pages/RksAgentPage').then((m) => ({ default: m.RksAgentPage })))
const SoaHub = lazy(() => import('./components/finance/soa/SoaHub').then((m) => ({ default: m.SoaHub })))
const PartyStatement = lazy(() => import('./components/finance/soa/PartyStatement').then((m) => ({ default: m.PartyStatement })))
const SoaPage = lazy(() => import('./pages/soa/SoaPage').then((m) => ({ default: m.SoaPage })))
import { KycScreen } from './pages/KycScreen'
import { MyWorkPage } from './components/work/WorkUi'
const StatementPage = lazy(() => import('./pages/soa/Statements').then((m) => ({ default: m.StatementPage })))
const StatementBookingPage = lazy(() => import('./pages/soa/Statements').then((m) => ({ default: m.StatementBookingPage })))
const SoaMonthPage = lazy(() => import('./pages/soa/SoaMonthPage').then((m) => ({ default: m.SoaMonthPage })))
const RateCardsPage = lazy(() => import('./pages/RateCardsPage').then((m) => ({ default: m.RateCardsPage })))
const CfsRoutes = lazy(() => import('./pages/cfs/CfsRoutes').then((m) => ({ default: m.CfsRoutes })))
const CfsHome = lazy(() => import('./pages/cfs/CfsF9').then((m) => ({ default: m.CfsHome })))
const HomePage = lazy(() => import('./pages/HomePage').then((m) => ({ default: m.HomePage })))
const TrackerPage = lazy(() => import('./pages/TrackerPage').then((m) => ({ default: m.TrackerPage })))
import { MfaGate } from './components/auth/MfaGate'
const CompanyChooserPage = lazy(() => import('./pages/CompanyChooserPage').then((m) => ({ default: m.CompanyChooserPage })))
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })))
const MySettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.MySettingsPage })))
const ExternalPortal = lazy(() => import('./pages/ExternalPortal').then((m) => ({ default: m.ExternalPortal })))
const UsersRolesPage = lazy(() => import('./pages/admin/UsersRolesPage').then((m) => ({ default: m.UsersRolesPage })))
const CompanySettingsPage = lazy(() => import('./pages/admin/CompanySettingsPage').then((m) => ({ default: m.CompanySettingsPage })))

// Lazy: pulls in @react-pdf/renderer. Admin-only build harness -- no reason
// for it to sit in the main bundle.

import { guardCompanyWall, useAuthStore, useCurrentUser } from './store/useAuthStore'
import { masterPlace } from './lib/masterAccess'
import { KINETIC_ONLY_EXACT, KINETIC_ONLY_PATHS, useCompanyKind, useFfKind, useRksLook, useTicksOn } from './lib/company'
import { effectiveAccess, isExternal, LANDING, type ModuleKey } from './lib/rbac'
import { Loading } from './components/ui/Loading'
import { NoAccessNote } from './components/ui/LockPage'

/** Gate a route by module access — redirect to the user's landing if denied. */
/** F6 (K18): the Rate cards page is for Admin only in RKS; the server enforces the same (policy in 0223). */
function RateCardsAdminOnly() {
  const user = useCurrentUser()
  const viewAs = useAuthStore((s) => s.viewAsRole)
  const rksLook = useRksLook()
  if (rksLook && (viewAs ?? user?.role) !== 'admin') return <Navigate to="/home" replace />
  return <RateCardsPage />
}

/** RKS Control modules open only for Admin (Settings is the exception and stays open to everyone). */
const RKS_ADMIN_ONLY_MODULES: ModuleKey[] = ['approvals', 'reports', 'master', 'users']

/** /bookings: RKS has no NVOCC module, so its old Bookings link opens the freight Bookings list; Kinetic keeps NVOCC bookings. */
function BookingsLink() {
  return <Navigate to={useCompanyKind() === 'rks' ? '/freight' : '/nvocc'} replace />
}

/** M4 (RKS, 16 Dec; Kinetic KR2): the old freight Free days page retires. Its links (Home tiles, bell) open the matching MNR filter.
 *  Kinetic's NVOCC free days and D&D stay on /dnd. Fedrex keeps the page. */
function DetentionOrMnr() {
  const kind = useFfKind()
  const [p] = useSearchParams()
  if (kind === 'rks') return <Navigate to={`/mnr-tracking${p.get('max') ? '?f=soon' : ''}`} replace />
  return <DetentionPage />
}

function Guard({ module, children }: { module: ModuleKey; children: ReactNode }) {
  const user = useCurrentUser()
  const access = useAccess()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const kind = useCompanyKind()
  const ticks = useTicksOn()
  const rksLook = useRksLook()
  const location = useLocation()
  // Siddharth 168–171: on RKS (and Kinetic, P0) a page the person can't open shows a short note in place, never a jump to Home.
  const deny = (to = '/home') => rksLook ? <NoAccessNote /> : <Navigate to={to} replace state={{ noAccess: location.pathname }} />
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />
  // Fedrex has its own screens under /cfs: none of the RKS or Kinetic modules open there, even by typing the address.
  if (kind === 'fedrex') return <Navigate to="/home" replace state={{ noAccess: location.pathname }} />
  // RKS has no carrier, container, HR or agent modules: those paths never open there, even by typing the address.
  if (kind === 'rks' && (KINETIC_ONLY_EXACT.includes(location.pathname) || KINETIC_ONLY_PATHS.some((p) => location.pathname === p || location.pathname.startsWith(p + '/')))) {
    return deny()
  }
  const role = viewAsRole ?? user.role
  const overrides = viewAsRole ? undefined : user.overrides
  // A8: at RKS the Approvals queue and the Bin/year-close page open by their keys.
  if (ticks && role !== 'admin' && (location.pathname === '/approvals' || location.pathname.startsWith('/admin/safety'))) {
    if (!access.loaded) return null
    const ok = location.pathname === '/approvals' ? access.can('appr.page.view') : access.any((k) => k.startsWith('settings.safety_') && k.endsWith('.view'))
    return ok ? <>{children}</> : deny()
  }
  // A7: at RKS each Master Data page opens by its own View key; a person with View but not Use sees it read-only.
  if (ticks && module === 'master' && role !== 'admin') {
    if (!access.loaded) return null
    const place = masterPlace(location.pathname)
    // Siddharth 182: Import from Excel is never open to staff on RKS, even by typing its address.
    if (rksLook && location.pathname.startsWith('/master/import')) return deny()
    if (!place.ids.some((id) => access.can('master.' + id + '.view'))) return deny()
    const viewOnly = place.use ? !access.can(place.use) : false
    return <>{viewOnly && <div className="mb-4 rounded-md border border-border bg-subtle px-3 py-2 text-sm text-muted">You can look at this list but not change it. Ask an Admin if you need to.</div>}{children}</>
  }
  // A6: at RKS Reports opens when the person holds any report view key.
  if (ticks && module === 'reports' && role !== 'admin') {
    if (!access.loaded) return null
    return ['rep.bookings.view', 'rep.gp.view', 'rep.receivables.view', 'rep.shipments.view', 'rep.overdue.view', 'rep.exceptions.view'].some((k) => access.can(k)) ? <>{children}</> : deny()
  }
  // A4: at RKS the Invoicing area (invoices, ageing, payables) opens by its own ticks, not by role.
  if (ticks && (module === 'accounts' || module === 'soa' || module === 'rks_agents') && role !== 'admin') {
    const key = module === 'soa' ? 'soa.page.view' : module === 'rks_agents' ? 'agents.list.view' : location.pathname.startsWith('/payables') ? 'acc.payables.view' : location.pathname.startsWith('/accounts/ageing') ? 'acc.ageing.view' : 'acc.invoices.view'
    if (!access.loaded) return null
    return access.can(key) ? <>{children}</> : deny()
  }
  // KP7 step 2: ticks open the module (the old role matrix is kept only for the Admin "view as role" preview)
  if (!viewAsRole && !access.loaded) return null
  if (viewAsRole ? effectiveAccess(role, overrides, module) === 'none' : !moduleOpenByTicks(module, role, access)) {
    return deny(LANDING[role])
  }
  // 7 Dec (Phase 20): at RKS the Control pages (Approvals, Reports, Master Data, Users & Roles, Bin & year close) are Admin only, even by link.
  if (ticks && RKS_ADMIN_ONLY_MODULES.includes(module) && role !== 'admin') {
    return deny()
  }
  return <>{children}</>
}

export default function App() {
  const user = useCurrentUser()
  const session = useAuthStore((s) => s.session)
  const profileStatus = useAuthStore((s) => s.profileStatus)
  const profileLoaded = useAuthStore((s) => s.profileLoaded)
  const authLoading = useAuthStore((s) => s.authLoading)
  const recoveryMode = useAuthStore((s) => s.recoveryMode)
  const initAuth = useAuthStore((s) => s.initAuth)
  const signOut = useAuthStore((s) => s.signOut)
  const activeCompanyId = useAuthStore((s) => s.activeCompanyId)
  const companiesLoading = useAuthStore((s) => s.companiesLoading)
  const companies = useAuthStore((s) => s.companies)
  const kind = useCompanyKind()
  const rksLook = useRksLook()

  useEffect(() => {
    initAuth()
  }, [initAuth])
  // Company wall: when this tab is shown again, make sure the saved active company is still this tab's.
  useEffect(() => {
    const onShow = () => { if (document.visibilityState === 'visible') void guardCompanyWall() }
    document.addEventListener('visibilitychange', onShow)
    return () => document.removeEventListener('visibilitychange', onShow)
  }, [])
  useIdleSignOut()

  // Checking for a persisted Supabase session — avoid flashing the login
  // screen before we know whether the user is already signed in.
  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg">
        <Loading />
      </div>
    )
  }

  // Arrived via a password-reset email link — set the new password before
  // anything else, regardless of session/profile state.
  if (recoveryMode) {
    return <ResetPasswordPage />
  }

  // Not signed in → login screen only
  if (!session) {
    return (
      <BrowserRouter>
        <NewVersionWatch />
        <Routes>
          {/* Portal pack 2.1: the company cards. shippingdesk.in shows only them once VITE_ROOT_PICKER is set. */}
          <Route path="/companies" element={<CompanyPickerPage />} />
          <Route path="*" element={rootPickerOn() && isRootHost(window.location.hostname) ? <CompanyPickerPage /> : <LoginPage />} />
        </Routes>
      </BrowserRouter>
    )
  }

  // Signed in, but an Admin hasn't approved + assigned a role yet
  if (profileStatus === null && !profileLoaded) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg">
        <Loading />
      </div>
    )
  }
  // an employee whose KYC is not approved sees only the KYC screen (the database refuses everything else for them)
  if (profileStatus === 'Pending KYC' || profileStatus === 'Rejected') {
    return <KycScreen onSignOut={signOut} />
  }
  if (profileStatus === 'Pending' || profileStatus === null) {
    return <AccountStatusScreen onSignOut={signOut} kind="pending" />
  }

  // Signed in, but the account has been suspended/rejected
  if (profileStatus === 'Suspended') {
    return <AccountStatusScreen onSignOut={signOut} kind="suspended" />
  }

  if (!user) {
    // Shouldn't happen given the checks above, but keep TypeScript honest
    // and avoid ever rendering the shell without a resolved profile.
    return <AccountStatusScreen onSignOut={signOut} kind="pending" />
  }

  /* Internal staff who belong to more than one company pick one before the
     shell loads. Customers and agents skip it entirely — their portal is
     scoped to their own shipments, not to a company workspace. */
  if (!isExternal(user.role)) {
    if (companiesLoading) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-bg">
          <p className="text-sm text-muted">Loading your companies…</p>
        </div>
      )
    }
    if (companies.length === 0) {
      return <AccountStatusScreen onSignOut={signOut} kind="nocompany" />
    }
    if (!activeCompanyId) {
      return <CompanyChooserPage />
    }
  }

  // External roles → scoped portal, no internal shell
  if (isExternal(user.role)) {
    return (
      <BrowserRouter>
        <NewVersionWatch />
        <Routes>
          <Route path="*" element={<ExternalPortal user={user} />} />
        </Routes>
      </BrowserRouter>
    )
  }

  // Internal staff → the ERP shell with per-route guards
  return (
    <MfaGate role={user.role} onSignOut={signOut}>
    <OtpGate onSignOut={signOut}>
    <DataUseGate onSignOut={signOut}>
    <BrowserRouter>
      <NewVersionWatch />
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<Navigate to={LANDING[user.role]} replace />} />
          <Route path="/login" element={<Navigate to={LANDING[user.role]} replace />} />
          {/* P0: Kinetic's old combined Bookings page is retired; NVOCC bookings live on /nvocc and KLF on /freight */}
          {/* final decisions 14 Dec: shippingdesk.in/bookings opens the Bookings list (it sent RKS to /nvocc, which RKS cannot open) */}
          <Route path="/bookings" element={<BookingsLink />} />
          <Route path="/fleet" element={<Guard module="fleet"><FleetPage /></Guard>} />
          <Route path="/fleet/moves" element={<Guard module="fleet"><DepotMovesPage /></Guard>} />
          <Route path="/fleet/:containerNo" element={<Guard module="fleet"><BoxPage /></Guard>} />
          <Route path="/fleet/balance" element={<Guard module="fleet"><BoxBalancePage /></Guard>} />
          <Route path="/dnd" element={<Guard module="dnd"><DndPage /></Guard>} />
          <Route path="/bl" element={<Guard module="bl_manifest"><BlManifestPage /></Guard>} />
          <Route path="/do" element={<Guard module="do_desk"><DoDeskPage /></Guard>} />
          <Route path="/agreements" element={<Guard module="agreements"><AgreementsPage /></Guard>} />
          <Route path="/nvocc" element={<Guard module="nvocc"><NvoccPage /></Guard>} />
          <Route path="/nvocc/:id" element={<Guard module="nvocc"><BookingDetailPage /></Guard>} />
          <Route path="/freight" element={<Guard module="freight"><FreightPage /></Guard>} />
          <Route path="/work" element={<Guard module="home"><MyWorkPage /></Guard>} />
          <Route path="/agents" element={<Guard module="rks_agents"><RksAgentsPage /></Guard>} />
          <Route path="/agents/:id" element={<Guard module="rks_agents"><RksAgentPage /></Guard>} />
          <Route path="/soa" element={<Guard module="soa"><>{rksLook ? <SoaHub /> : <SoaPage />}</></Guard>} />
          <Route path="/soa/nvocc" element={<Guard module="soa"><SettlementListPage /></Guard>} />
          <Route path="/soa/nvocc/:id" element={<Guard module="soa"><SettlementDetailPage /></Guard>} />
          {/* final decisions: on RKS and Kinetic (KR5) the SOA reports are a tab of the SOA page */}
          <Route path="/soa/reports" element={rksLook ? <Navigate to="/soa?tab=reports" replace /> : <Guard module="soa"><><SoaPage /></></Guard>} />
          <Route path="/soa/party/:kind/:id" element={<Guard module="soa"><><PartyStatement /></></Guard>} />
          <Route path="/soa/statement/:id" element={<Guard module="soa"><><StatementPage /></></Guard>} />
          <Route path="/soa/statement/:id/booking/:shipId" element={<Guard module="soa"><><StatementBookingPage /></></Guard>} />
          <Route path="/soa/:agentId/:month" element={<Guard module="soa"><><SoaMonthPage /></></Guard>} />
          <Route path="/freight/new" element={<Navigate to="/freight" replace />} />
          <Route path="/freight/quotations" element={<Guard module="freight"><QuotationsPage /></Guard>} />
          <Route path="/freight/rate-cards" element={<Guard module="freight"><><RateCardsAdminOnly /></></Guard>} />
          <Route path="/freight/:id" element={<Guard module="freight"><FfDetailPage /></Guard>} />
          <Route path="/mnr-tracking" element={<Guard module="freight"><MnrTrackingPage /></Guard>} />
          <Route path="/mnr" element={<Guard module="mnr"><MnrPage /></Guard>} />
          <Route
            path="/mnr/container-report"
            element={
              <Guard module="mnr">
                <ContainerPositionReportPage />
              </Guard>
            }
          />
          <Route path="/accounts" element={<Guard module="accounts"><><AccountsPage /></></Guard>} />
          {/* #101: on RKS these two are tabs of Invoicing; the old addresses open the tab */}
          <Route path="/payables" element={rksLook ? <Navigate to="/accounts?tab=payables" replace /> : <Guard module="accounts"><><PayablesPage /></></Guard>} />
          <Route path="/accounts/ageing" element={rksLook ? <Navigate to="/accounts?tab=ageing" replace /> : <Guard module="accounts"><><AgeingPage /></></Guard>} />
          <Route path="/inbox" element={<MailInboxPage />} />
          <Route path="/portal-requests" element={<Guard module="freight"><PortalRequestsPage /></Guard>} />
          <Route path="/detention" element={<Guard module="tracker"><DetentionOrMnr /></Guard>} />
          <Route path="/master" element={<Guard module="master"><MasterDataPage /></Guard>} />
          <Route path="/master/parties" element={<Guard module="master"><PartiesMasterPage /></Guard>} />
          <Route path="/master/parties/new" element={<Guard module="master"><AddPartyPage /></Guard>} />
          <Route path="/master/import" element={<Guard module="master"><ImportPage /></Guard>} />
          <Route path="/master/parties/:code" element={<Guard module="master"><PartyDetailPage /></Guard>} />
          <Route path="/master/vendors" element={<Guard module="master"><VendorsHubPage /></Guard>} />
          <Route path="/master/vendors/cfs" element={<Guard module="master"><CfsMasterPage /></Guard>} />
          <Route path="/master/vendors/empty-yards" element={<Guard module="master"><EmptyYardsGroupPage /></Guard>} />
          <Route path="/master/lifecycle-steps" element={<Guard module="master"><LifecycleStepsMasterPage /></Guard>} />
          <Route path="/master/lines" element={<Guard module="master"><LinesMasterPage /></Guard>} />
          <Route path="/master/agents" element={<Guard module="master"><AgentsMasterPage /></Guard>} />
          <Route path="/master/invoicing" element={<Guard module="master"><InvoiceItemsMasterPage /></Guard>} />
          <Route path="/master/hs-codes" element={<Guard module="master"><HsCodesMasterPage /></Guard>} />
          <Route path="/master/document-fees" element={<Guard module="master"><DocumentFeesMasterPage /></Guard>} />
          <Route path="/master/vessels" element={<Guard module="master"><VesselsMasterPage /></Guard>} />
          <Route path="/master/vessels/new" element={<Guard module="master"><AddVesselPage /></Guard>} />
          <Route path="/master/vessels/:id" element={<Guard module="master"><VesselDetailPage /></Guard>} />
          <Route path="/master/containers" element={<Guard module="master"><ContainersHubPage /></Guard>} />
          <Route path="/master/containers/fleet" element={<Guard module="master"><ContainersMasterPage /></Guard>} />
          <Route path="/master/containers/fleet/:containerNo" element={<Guard module="master"><ContainerDetailPage /></Guard>} />
          <Route path="/master/containers/empty-depots" element={<Guard module="master"><EmptyDepotsMasterPage /></Guard>} />
          <Route path="/master/containers/empty-depots/new" element={<Guard module="master"><AddEmptyDepotPage /></Guard>} />
          <Route path="/master/containers/empty-depots/:id" element={<Guard module="master"><EmptyDepotDetailPage /></Guard>} />
          <Route path="/master/banks" element={<Guard module="master"><BanksMasterPage /></Guard>} />
          <Route path="/master/payment-terms" element={<Guard module="master"><PaymentTermsMasterPage /></Guard>} />
          <Route path="/master/incoterms" element={<Guard module="master"><IncotermsMasterPage /></Guard>} />
          <Route path="/master/parties/merge" element={<Guard module="master"><PartyMergePage /></Guard>} />
          <Route path="/master/surveyors" element={<Guard module="master"><SurveyorsMasterPage /></Guard>} />
          <Route path="/master/chas" element={<Guard module="master"><ChasMasterPage /></Guard>} />
          <Route path="/master/ports" element={<Guard module="master"><PortsHubPage /></Guard>} />
          <Route path="/master/ports/sea-ports" element={<Guard module="master"><SeaPortsMasterPage /></Guard>} />
          <Route path="/master/ports/sea-ports/new" element={<Guard module="master"><AddSeaPortPage /></Guard>} />
          <Route path="/master/ports/sea-ports/:id" element={<Guard module="master"><SeaPortDetailPage /></Guard>} />
          <Route path="/master/ports/icds" element={<Guard module="master"><IcdsMasterPage /></Guard>} />
          <Route path="/master/ports/icds/new" element={<Guard module="master"><AddIcdPage /></Guard>} />
          <Route path="/master/ports/icds/:id" element={<Guard module="master"><IcdDetailPage /></Guard>} />
          <Route path="/master/ports/air-ports" element={<Guard module="master"><AirPortsMasterPage /></Guard>} />
          <Route path="/master/ports/air-ports/new" element={<Guard module="master"><AddAirPortPage /></Guard>} />
          <Route path="/master/ports/air-ports/:id" element={<Guard module="master"><AirPortDetailPage /></Guard>} />
          <Route path="/master/misc" element={<Guard module="master"><MiscellaneousHubPage /></Guard>} />
          <Route path="/master/misc/uom" element={<Guard module="master"><UnitsOfMeasurementMasterPage /></Guard>} />
          <Route path="/master/misc/package-types" element={<Guard module="master"><PackageTypesMasterPage /></Guard>} />
          <Route path="/master/misc/currencies" element={<Guard module="master"><CurrenciesMasterPage /></Guard>} />
          <Route path="/home" element={kind === 'fedrex' ? <CfsHome /> : <HomePage />} />
          <Route path="/cfs/*" element={kind === 'fedrex' ? <CfsRoutes /> : <Navigate to="/home" replace />} />
          <Route path="/tracker" element={<Guard module="tracker"><TrackerPage /></Guard>} />
          {/* final decisions (Part D): no Approvals page on RKS; close requests are decided from the bell, past decisions are on the booking's History */}
          <Route path="/approvals" element={kind === 'rks' ? <Navigate to="/home" replace /> : <Guard module="approvals"><ApprovalsPage /></Guard>} />
          <Route path="/requests" element={<Guard module="approvals"><RequestsPage /></Guard>} />
          <Route path="/customers" element={<Guard module="customers"><CustomersPage /></Guard>} />
          <Route path="/portal/customer" element={<Navigate to="/customers" replace />} />
          <Route path="/customers/:id" element={<Guard module="customers"><CustomersPage /></Guard>} />
          <Route path="/portal/agent" element={<Guard module="agents"><AgentsPage /></Guard>} />
          <Route path="/me" element={<PersonalPage />} />
          {/* Siddharth 174: a staff member's own booking-close requests (RKS only) */}
          {/* Siddharth 35: the KYC form as a normal page, so staff upload without being locked out (RKS only) */}
          <Route path="/my-kyc" element={rksLook ? <KycScreen inApp /> : <Navigate to="/home" replace />} />
          <Route path="/my-requests" element={rksLook ? <Guard module="home"><MyRequestsPage /></Guard> : <Navigate to="/home" replace />} />
          <Route path="/help" element={<HelpPage />} />
          <Route path="/help/:slug" element={<HelpTopicPage />} />
          <Route path="/people/:id" element={<Guard module="users"><><PersonalPage /></></Guard>} />
          {/* RKS final (251): at RKS (and Kinetic, KR1) the Workbook library and Bin and year close are Settings tabs; the old addresses open them */}
          <Route path="/admin/database" element={rksLook ? <Navigate to="/settings?tab=workbooks" replace /> : <Guard module="users"><AdminDatabasePage /></Guard>} />
          <Route path="/reports" element={<Guard module="reports"><ReportsPage /></Guard>} />
          {/* RKS Finance section: RKS only; Admin, or staff with Finance boxes in Detailed access (FinanceGuard turns everyone else away). */}
          <Route path="/finance/*" element={<FinanceSection />} />
          <Route path="/hr" element={<Guard module="hr"><HrPage /></Guard>} />
          <Route path="/settings" element={<Guard module="settings"><SettingsPage /></Guard>} />
          {/* RKS final (241): the person's own settings, from the profile menu (other companies are sent back to Settings) */}
          <Route path="/my-settings" element={<MySettingsPage />} />
          <Route path="/admin/safety" element={rksLook ? <Navigate to="/settings?tab=bin" replace /> : <Guard module="users"><SafetyPage /></Guard>} />
          <Route path="/admin/users" element={<Guard module="users"><><UsersRolesPage /></></Guard>} />
          <Route path="/master/company" element={<Guard module="master"><CompanySettingsPage /></Guard>} />
          {/* Phase 1 document-engine harness. Admin-only, unlinked. */}
          <Route path="*" element={<Navigate to={LANDING[user.role]} replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
    </DataUseGate>
    </OtpGate>
    </MfaGate>
  )
}

/** Shown to a signed-in Supabase user whose profile isn't yet Active —
    either awaiting Admin approval + role assignment, or suspended/rejected. */
function AccountStatusScreen({ kind, onSignOut }: { kind: 'pending' | 'suspended' | 'nocompany'; onSignOut: () => void }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-bg px-4">
      <div className="w-full max-w-sm rounded-card border border-line bg-surface p-6 text-center shadow-card">
        <h1 className="text-base font-semibold text-heading">
          {kind === 'pending' ? 'Awaiting Admin approval' : kind === 'nocompany' ? 'No company access' : 'Account suspended'}
        </h1>
        <p className="mt-2 text-sm text-muted">
          {kind === 'pending'
            ? "You're signed in, but an Admin still needs to approve your account and assign you a role before you can access the app."
            : kind === 'nocompany'
            ? 'Your account is not linked to any company yet. Ask your Admin to give you access to Kinetic or RKS.'
            : 'This account has been suspended. Contact your administrator if you believe this is a mistake.'}
        </p>
        <button
          onClick={onSignOut}
          className="mt-5 text-xs font-medium text-link hover:underline"
        >
          Sign out
        </button>
      </div>
    </div>
  )
}
