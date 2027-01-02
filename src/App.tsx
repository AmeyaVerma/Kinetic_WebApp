import { requestedView } from './lib/portalView'
import { useIdleSignOut } from './lib/useIdleSignOut'
import { OtpGate } from './components/auth/OtpGate'
import { DataUseGate } from './components/auth/DataUseGate'
import { BrowserRouter, Routes, Route, Navigate, useLocation, useSearchParams } from 'react-router-dom'
import { NewVersionWatch } from './lib/appVersion'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { justSignedIn } from './lib/authTransition'
import { SignInHold } from './components/ui/SignInHold'
import { Layout } from './components/layout/Layout'
import { Guard } from './components/layout/RouteGuard'
const FreeDaysMrPage = lazy(() => import('./pages/kinetic/MergedPages').then((m) => ({ default: m.FreeDaysMrPage })))
const DocumentsPage = lazy(() => import('./pages/kinetic/MergedPages').then((m) => ({ default: m.DocumentsPage })))
const BlApprovalsPage = lazy(() => import('./pages/kinetic/BlApprovalsPage').then((m) => ({ default: m.BlApprovalsPage })))
const KlApprovalsPage = lazy(() => import('./pages/kinetic/MergedPages').then((m) => ({ default: m.KlApprovalsPage })))
const KlPeoplePage = lazy(() => import('./pages/kinetic/MergedPages').then((m) => ({ default: m.KlPeoplePage })))
const KlMasterDataPage = lazy(() => import('./pages/kinetic/MergedPages').then((m) => ({ default: m.KlMasterDataPage })))
const MnrTrackingPage = lazy(() => import('./pages/MnrTrackingPage').then((m) => ({ default: m.MnrTrackingPage })))
const FleetPage = lazy(() => import('./pages/kinetic/FleetPage').then((m) => ({ default: m.FleetPage })))
const BoxBalancePage = lazy(() => import('./pages/kinetic/BoxBalancePage').then((m) => ({ default: m.BoxBalancePage })))
const BoxPage = lazy(() => import('./pages/kinetic/BoxPage').then((m) => ({ default: m.BoxPage })))
const DndPage = lazy(() => import('./pages/kinetic/DndPage').then((m) => ({ default: m.DndPage })))
const BlManifestPage = lazy(() => import('./pages/kinetic/BlManifestPage').then((m) => ({ default: m.BlManifestPage })))
const DoDeskPage = lazy(() => import('./pages/kinetic/DoDeskPage').then((m) => ({ default: m.DoDeskPage })))
const SimpleMnrPage = lazy(() => import('./pages/rks/SimpleMnrPage').then((m) => ({ default: m.SimpleMnrPage })))
const HelpPage = lazy(() => import('./pages/HelpPage').then((m) => ({ default: m.HelpPage })))
const HelpTopicPage = lazy(() => import('./pages/HelpPage').then((m) => ({ default: m.HelpTopicPage })))
const PersonalPage = lazy(() => import('./pages/PersonalPage').then((m) => ({ default: m.PersonalPage })))
const WeeklyCheckPage = lazy(() => import('./pages/rks/WeeklyCheckPage').then((m) => ({ default: m.WeeklyCheckPage })))
const MorningPage = lazy(() => import('./pages/rks/MorningPage').then((m) => ({ default: m.MorningPage })))
const MyRequestsPage = lazy(() => import('./pages/MyRequestsPage').then((m) => ({ default: m.MyRequestsPage })))
const AdminDatabasePage = lazy(() => import('./pages/AdminDatabasePage').then((m) => ({ default: m.AdminDatabasePage })))
const FinanceSection = lazy(() => import('./components/finance/section/FinancePage').then((m) => ({ default: m.FinanceSection })))
const ReportsPage = lazy(() => import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage })))
const PayablesPage = lazy(() => import('./pages/PayablesPage').then((m) => ({ default: m.PayablesPage })))
const AccountsPage = lazy(() => import('./pages/AccountsPage').then((m) => ({ default: m.AccountsPage })))
const AgeingPage = lazy(() => import('./pages/AgeingPage').then((m) => ({ default: m.AgeingPage })))
const MailInboxPage = lazy(() => import('./pages/MailInboxPage').then((m) => ({ default: m.MailInboxPage })))
const DeliveryOrdersPage = lazy(() => import('./pages/rks/DeliveryOrdersPage').then((m) => ({ default: m.DeliveryOrdersPage })))
const RksInboxPage = lazy(() => import('./pages/rks/RksInboxPage').then((m) => ({ default: m.RksInboxPage })))
const LineLocalChargesPage = lazy(() => import('./pages/LocalChargesPage').then((m) => ({ default: m.LineLocalChargesPage })))
const LocalChargesPage = lazy(() => import('./pages/LocalChargesPage').then((m) => ({ default: m.LocalChargesPage })))
const InvoiceApprovalsPage = lazy(() => import('./pages/rks/SimpleInvoicingPage').then((m) => ({ default: m.RksInvoiceApprovals }))) // the MD's own Invoicing on the simple view, else the approvals page
const PortalRequestsPage = lazy(() => import('./pages/rks/PortalRequestsPage').then((m) => ({ default: m.PortalRequestsPage })))
const DetentionPage = lazy(() => import('./pages/DetentionPage').then((m) => ({ default: m.DetentionPage })))
const NvoccPage = lazy(() => import('./pages/NvoccPage').then((m) => ({ default: m.NvoccPage })))
const BlMakerPage = lazy(() => import('./pages/kinetic/BlMakerPage').then((m) => ({ default: m.BlMakerPage })))
const BookingDetailPage = lazy(() => import('./pages/BookingDetailPage').then((m) => ({ default: m.BookingDetailPage })))
const SafetyPage = lazy(() => import('./pages/admin/SafetyPage').then((m) => ({ default: m.SafetyPage })))
const ApprovalsPage = lazy(() => import('./pages/ApprovalsPage').then((m) => ({ default: m.ApprovalsPage })))
const MnrPage = lazy(() => import('./pages/kinetic/MnrPage').then((m) => ({ default: m.MnrPage })))
const AgreementsPage = lazy(() => import('./pages/kinetic/AgreementsPage').then((m) => ({ default: m.AgreementsPage })))
const PortInvoicesPage = lazy(() => import('./pages/kinetic/PortInvoicesPage').then((m) => ({ default: m.PortInvoicesPage })))
const SettlementListPage = lazy(() => import('./pages/kinetic/SettlementPage').then((m) => ({ default: m.SettlementListPage })))
const SettlementDetailPage = lazy(() => import('./pages/kinetic/SettlementPage').then((m) => ({ default: m.SettlementDetailPage })))
const KlMnrBookingPage = lazy(() => import('./pages/mnr/KlMnrBookingPage').then((m) => ({ default: m.KlMnrBookingPage })))
const MnrBookingPage = lazy(() => import('./pages/mnr/MnrBookingPage').then((m) => ({ default: m.MnrBookingPage })))
const ContainerPositionReportPage = lazy(() => import('./pages/mnr/ContainerPositionReportPage').then((m) => ({ default: m.ContainerPositionReportPage })))
const QuickBookingPage = lazy(() => import('./pages/rks/QuickBookingPage').then((m) => ({ default: m.QuickBookingPage })))
const AlertsPage = lazy(() => import('./pages/rks/AlertsPage').then((m) => ({ default: m.AlertsPage })))
const MoneyPage = lazy(() => import('./pages/rks/MoneyPage').then((m) => ({ default: m.MoneyPage })))
const AgentsRoot = lazy(() => import('./pages/rks/AgentFiguresPage').then((m) => ({ default: m.AgentsRoot })))
const CustomersRoot = lazy(() => import('./pages/rks/CustomerFiguresPage').then((m) => ({ default: m.CustomersRoot })))
const RatesPage = lazy(() => import('./pages/rks/RatesPage').then((m) => ({ default: m.RatesPage })))
const ProfitPage = lazy(() => import('./pages/rks/ProfitPage').then((m) => ({ default: m.ProfitPage })))
const CompanyReportPage = lazy(() => import('./pages/rks/CompanyReportPage').then((m) => ({ default: m.CompanyReportPage })))
const CustomerSummaryPage = lazy(() => import('./pages/CustomerSummaryPage').then((m) => ({ default: m.CustomerSummaryPage })))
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
const EnquiriesPage = lazy(() => import('./pages/EnquiriesPage').then((m) => ({ default: m.EnquiriesPage })))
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
const RksHrPage = lazy(() => import('./pages/rks/RksHrPage').then((m) => ({ default: m.RksHrPage })))
import { LoginPage } from './pages/LoginPage'
import { ResetPasswordPage } from './pages/ResetPasswordPage'
import { CompanyPickerPage } from './pages/CompanyPickerPage'
import { isRootHost, PORTAL_SITES, rootPickerOn } from './lib/portalHost'
import { PRIVACY_PATH, privacyKinds } from './lib/privacyPage'
import { ContinueAtScreen } from './components/auth/ContinueAtScreen'
import { keptPath, movePath } from './lib/companyAddress'
import { startHandoff, withHandoffParam } from './lib/companyHandoff'
import { companyAddressUrl } from './lib/companyAddress'
import type { CompanyKind } from './lib/companyKind'
const RksAgentPage = lazy(() => import('./pages/RksAgentPage').then((m) => ({ default: m.RksAgentPage })))
const SoaHub = lazy(() => import('./components/finance/soa/SoaHub').then((m) => ({ default: m.SoaHub })))
const PartyStatement = lazy(() => import('./components/finance/soa/PartyStatement').then((m) => ({ default: m.PartyStatement })))
const SoaPage = lazy(() => import('./pages/soa/SoaPage').then((m) => ({ default: m.SoaPage })))
import { KycScreen } from './pages/KycScreen'
import { MyWorkPage } from './components/work/WorkUi'
const StatementPage = lazy(() => import('./pages/soa/Statements').then((m) => ({ default: m.StatementPage })))
const StatementBookingPage = lazy(() => import('./pages/soa/Statements').then((m) => ({ default: m.StatementBookingPage })))
const SoaMonthPage = lazy(() => import('./pages/soa/SoaMonthPage').then((m) => ({ default: m.SoaMonthPage })))
const RksSoaPage = lazy(() => import('./pages/soa/RksSoaPage').then((m) => ({ default: m.RksSoaPage })))
const RateCardsPage = lazy(() => import('./pages/RateCardsPage').then((m) => ({ default: m.RateCardsPage })))
const CfsRoutes = lazy(() => import('./pages/cfs/CfsRoutes').then((m) => ({ default: m.CfsRoutes })))
const CfsHome = lazy(() => import('./pages/cfs/CfsF9').then((m) => ({ default: m.CfsHome })))
const HomePage = lazy(() => import('./pages/HomePage').then((m) => ({ default: m.HomePage })))
const TrackerPage = lazy(() => import('./pages/TrackerPage').then((m) => ({ default: m.TrackerPage })))
import { MfaGate } from './components/auth/MfaGate'
const DevPreview = import.meta.env.DEV ? lazy(() => import('./pages/DevPreview').then((m) => ({ default: m.DevPreview }))) : null
const PrivacyPage = lazy(() => import('./pages/PrivacyPage'))
const loadChooser = () => import('./pages/CompanyChooserPage')
const CompanyChooserPage = lazy(() => loadChooser().then((m) => ({ default: m.CompanyChooserPage })))
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })))
const MySettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.MySettingsPage })))
const PortalViewAs = lazy(() => import('./pages/rks/portal/PortalViewAs').then((m) => ({ default: m.PortalViewAs })))
const ExternalPortal = lazy(() => import('./pages/ExternalPortal').then((m) => ({ default: m.ExternalPortal })))
const UsersRolesPage = lazy(() => import('./pages/admin/UsersRolesPage').then((m) => ({ default: m.UsersRolesPage })))
const CompanySettingsPage = lazy(() => import('./pages/admin/CompanySettingsPage').then((m) => ({ default: m.CompanySettingsPage })))

// Lazy: pulls in @react-pdf/renderer. Admin-only build harness -- no reason
// for it to sit in the main bundle.

import { guardCompanyWall, useAuthStore, useCurrentUser } from './store/useAuthStore'
import { useCompanyKind, useFfKind, useRksLook } from './lib/company'
import { useFeature } from './lib/features'
import { useSimpleView } from './lib/simpleView'
import { simpleInvoicingPath } from './components/layout/nav'
import { isExternal, LANDING } from './lib/rbac'
import { BootCard } from './components/ui/BootCard'
import { browserLoadingKind } from './lib/loadingBrand'
import { handoffKind } from './lib/companyHandoff'
import { CompanyVeil } from './components/ui/CompanyVeil'

/**
 * Row 001 (Kinetic audit): the loading screens before the shell (checking the sign-in, the profile, "Loading your companies…").
 * When the app is Kinetic Line's (open company, kinetic.* address, or Kinetic last opened on this browser) the Kinetic logo reveal plays;
 * RKS and everyone else keep the plain loading look. It is the same element at each step, so the reveal plays once and does not restart.
 */
function BootLoading({ text }: { text?: string }) {
  return <><BootScreen text={text} /><BootWatch /></>
}

function BootScreen({ text }: { text?: string }) {
  const activeName = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name)
  // Siddharth 20 Dec: RKS or Fedrex just picked: their colour screen stays up while the company loads (no white page, no spinner)
  const opening = handoffKind()
  if (opening) return <CompanyVeil kind={opening} waiting />
  return <BootCard kind={browserLoadingKind(activeName)} text={text} />
}

/**
 * Siddharth, 22 Dec ("sudarshan sir has trouble loading the website always, always takes 6-7 tries"): the start-up screen never waits for
 * ever. After 20 seconds the page reloads by itself, once in two minutes; if it is still stuck after that, a bar says so with a Reload button.
 */
const BOOT_RELOAD_KEY = 'boot-stuck-reload-at'
function BootWatch() {
  const [stuck, setStuck] = useState(false)
  useEffect(() => {
    const t = window.setTimeout(() => {
      let last = 0
      try { last = Number(sessionStorage.getItem(BOOT_RELOAD_KEY) || 0) } catch { /* private mode */ }
      if (Date.now() - last > 120_000) {
        try { sessionStorage.setItem(BOOT_RELOAD_KEY, String(Date.now())) } catch { /* private mode */ }
        window.location.reload()
        return
      }
      setStuck(true)
    }, 20_000)
    return () => window.clearTimeout(t)
  }, [])
  if (!stuck) return null
  return (
    <div role="alert" data-testid="boot-stuck" className="fixed bottom-4 left-1/2 z-[80] flex -translate-x-1/2 items-center gap-3 rounded-btn border border-border bg-surface px-4 py-2 text-xs text-text shadow-card">
      <span>This is taking longer than usual. Check the internet connection.</span>
      <button type="button" onClick={() => window.location.reload()} className="press rounded-btn bg-accent px-3 py-1 font-semibold text-accent-ink">Reload</button>
    </div>
  )
}

/** Gate a route by module access — redirect to the user's landing if denied. */
/** F6 (K18): the Rate cards page is for Admin only in RKS; the server enforces the same (policy in 0223). */
function RateCardsAdminOnly() {
  const user = useCurrentUser()
  const viewAs = useAuthStore((s) => s.viewAsRole)
  const rksLook = useRksLook()
  if (rksLook && (viewAs ?? user?.role) !== 'admin') return <Navigate to="/home" replace />
  return <RateCardsPage />
}

/**
 * Kinetic: an old address of a page that is now a tab of a merged page (Free days & M&R, Documents, Approvals, People and Permissions,
 * Master data) opens that tab, keeping the rest of the address (MNR tracking's Import / Export choice and filters travel along).
 */
function MovedTo({ path, tab }: { path: string; tab: string }) {
  const [p] = useSearchParams()
  const q = new URLSearchParams(p)
  const own = q.get('tab')
  q.set('tab', own && ['Import', 'Export'].includes(own) ? own : tab)
  return <Navigate to={`${path}?${q.toString()}`} replace />
}

/** /bookings: RKS has no NVOCC module, so its old Bookings link opens the freight Bookings list; Kinetic keeps NVOCC bookings. */
function BookingsLink() {
  return <Navigate to={useCompanyKind() === 'rks' ? '/freight' : '/nvocc'} replace />
}

/** M4 (RKS, 16 Dec; Kinetic KR2): the old freight Free days page retires. Its links (Home tiles, bell) open the matching MNR filter.
 *  Kinetic's NVOCC free days and D&D stay on /dnd. Fedrex keeps the page. */
function DetentionOrMnr() {
  const kind = useFfKind()
  const [p] = useSearchParams()
  if (kind === 'rks') return <Navigate to={`/mnr-tracking${p.get('max') ? '?f=soon' : p.get('view') === 'over' ? '?f=over' : ''}`} replace />
  return <DetentionPage />
}

/** Simple view (22 Dec, lib/simpleView.ts): MNR is the ICD pendency report with TEU totals; an old link to one booking's MNR page opens it too. */
function MnrHome() { return useSimpleView() ? <SimpleMnrPage /> : <MnrTrackingPage /> }
function MnrOneBooking() { return useSimpleView() ? <Navigate to="/mnr-tracking" replace /> : <MnrBookingPage /> }
/** Simple view: Inbox is off the menu and Invoicing is in its place, so an old Inbox link opens Invoicing. */
function RksInbox() { return useSimpleView() ? <Navigate to={simpleInvoicingPath()} replace /> : <RksInboxPage /> }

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
  const companiesError = useAuthStore((s) => s.companiesError)
  const companies = useAuthStore((s) => s.companies)
  const wrongAddress = useAuthStore((s) => s.wrongAddress)
  const continueAt = useAuthStore((s) => s.continueAt)
  const kind = useCompanyKind()
  const rksLook = useRksLook()
  const soaSheet = useFeature('freight_soa')

  useEffect(() => {
    initAuth()
  }, [initAuth])
  // Company wall: when this tab is shown again the saved company is put back to this tab's (useAuthStore registers it, no reload).
  useIdleSignOut()

  // Screens drawn with made-up data for screenshots (npm run dev only)
  if (DevPreview && window.location.pathname.startsWith('/__preview/')) return <Suspense fallback={null}><DevPreview /></Suspense>

  // A11: the privacy page opens for anyone, signed in or not
  const privacy = window.location.pathname === PRIVACY_PATH ? privacyKinds(window.location.hostname, window.location.search) : null
  if (privacy) return <Suspense fallback={null}><PrivacyPage kinds={privacy} /></Suspense>

  // Checking for a persisted Supabase session — avoid flashing the login
  // screen before we know whether the user is already signed in.
  if (authLoading) return <BootLoading />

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
  // Siddharth 20 Dec: straight after a sign-in the sign-in screen stays up (button reads Signed in) instead of a loading screen
  if (profileStatus === null && !profileLoaded) return justSignedIn() ? <SignInHold /> : <BootLoading />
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
    if (companiesLoading) return justSignedIn() ? <SignInHold /> : <BootLoading text="Loading your companies…" />
    if (companies.length === 0) {
      // 18 Dec (shared): a failed load is not "No company access"; it offers a Retry
      if (companiesError) return <CompaniesLoadFailed onSignOut={signOut} />
      return <AccountStatusScreen onSignOut={signOut} kind="nocompany" />
    }
    // Subdomains v2: one-company staff who signed in on shippingdesk.in continue at their company's address (same session, no second sign-in)
    if (continueAt) {
      const go = () => window.location.assign(withHandoffParam(companyAddressUrl(continueAt, movePath(keptPath(window.location.pathname, window.location.search, window.location.hash))), startHandoff(continueAt)))
      return <ContinueAtScreen kind={continueAt} onContinue={go} onSignOut={signOut} />
    }
    // S3 (4): kinetic.shippingdesk.in opened by someone who is not Kinetic staff
    if (wrongAddress) return <WrongAddressScreen company={wrongAddress} own={companies.map((c) => c.kind!)} onSignOut={signOut} />
    if (!activeCompanyId) {
      return <Suspense fallback={justSignedIn() ? <SignInHold /> : <BootLoading />}><CompanyChooserPage /></Suspense>
    }
  }

  // Rule 24 (docs/RKS_PORTAL_RULES.md): an Admin looks at the customer portal as one login sees it, in its own tab
  const view = user.role === 'admin' && (kind === 'rks' || kind === 'kinetic') ? requestedView() : null
  if (view) return (
    <MfaGate role={user.role} onSignOut={signOut}><OtpGate onSignOut={signOut}><DataUseGate onSignOut={signOut}>
      <BrowserRouter><Suspense fallback={<BootLoading />}><PortalViewAs user={user} account={view} /></Suspense></BrowserRouter>
    </DataUseGate></OtpGate></MfaGate>
  )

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
      <CompanyWallOnPageChange />
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<Navigate to={LANDING[user.role]} replace />} />
          <Route path="/login" element={<Navigate to={LANDING[user.role]} replace />} />
          {/* P0: Kinetic's old combined Bookings page is retired; NVOCC bookings live on /nvocc and KLF on /freight */}
          {/* final decisions 14 Dec: shippingdesk.in/bookings opens the Bookings list (it sent RKS to /nvocc, which RKS cannot open) */}
          <Route path="/bookings" element={<BookingsLink />} />
          <Route path="/fleet" element={<Guard module="fleet"><FleetPage /></Guard>} />
          {/* Siddharth 18 Dec: Depot moves is gone; a booking's box dates are set on its Lifecycle, Container info or MNR tracking */}
          <Route path="/fleet/moves" element={<MovedTo path="/free-days" tab="tracking" />} />
          <Route path="/fleet/:containerNo" element={<Guard module="fleet"><BoxPage /></Guard>} />
          <Route path="/fleet/balance" element={<Guard module="fleet"><BoxBalancePage /></Guard>} />
          {/* Kinetic audit rows 003b/004: Free days & D&D, MNR tracking and M&R are one page; BL & manifest and DO desk are "Documents". Old addresses open the tab. */}
          <Route path="/free-days" element={kind === 'kinetic' ? <FreeDaysMrPage /> : <Guard module="dnd"><FreeDaysMrPage /></Guard>} />
          <Route path="/documents" element={kind === 'kinetic' ? <DocumentsPage /> : <Guard module="bl_manifest"><DocumentsPage /></Guard>} />
          <Route path="/dnd" element={kind === 'kinetic' ? <MovedTo path="/free-days" tab="dnd" /> : <Guard module="dnd"><DndPage /></Guard>} />
          <Route path="/bl" element={kind === 'kinetic' ? <MovedTo path="/documents" tab="bl" /> : <Guard module="bl_manifest"><BlManifestPage /></Guard>} />
          <Route path="/do" element={kind === 'kinetic' ? <MovedTo path="/documents" tab="do" /> : <Guard module="do_desk"><DoDeskPage /></Guard>} />
          <Route path="/agreements" element={kind === 'kinetic' ? <Navigate to="/master/agents" replace /> : <Guard module="agreements"><AgreementsPage /></Guard>} />
          <Route path="/nvocc" element={<Guard module="nvocc" list><NvoccPage /></Guard>} />
          <Route path="/nvocc/:id" element={<Guard module="nvocc"><BookingDetailPage /></Guard>} />
          {/* Kinetic: one BL on its own screen; without a number of its own, the booking's first BL */}
          <Route path="/nvocc/:id/bl/:blId?" element={<Guard module="nvocc"><BlMakerPage /></Guard>} />
          <Route path="/freight" element={<Guard module="freight" list><FreightPage /></Guard>} />
          {/* RKS change 6 (19 Dec): Enquiries (EnquiriesPage sends home whoever may not open them; the table refuses them too, SQL 4087) */}
          <Route path="/enquiries" element={<EnquiriesPage />} />
          {/* audit F187: where each delivery order stands and whose turn it is (RKS; Kinetic freight by the switch delivery_orders, read on the page) */}
          <Route path="/delivery-orders" element={kind === 'rks' || kind === 'kinetic' ? <Guard module="freight"><DeliveryOrdersPage /></Guard> : <Navigate to="/home" replace />} />
          <Route path="/work" element={<Guard module="home"><MyWorkPage /></Guard>} />
          <Route path="/agents" element={<Guard module="rks_agents"><AgentsRoot /></Guard>} />
          <Route path="/agents/:id" element={<Guard module="rks_agents"><RksAgentPage /></Guard>} />
          <Route path="/soa" element={<Guard module="soa"><>{rksLook ? <SoaHub /> : <SoaPage />}</></Guard>} />
          <Route path="/port-invoices" element={<Guard module="accounts"><PortInvoicesPage /></Guard>} />
          <Route path="/soa/nvocc" element={<Guard module="soa"><SettlementListPage /></Guard>} />
          <Route path="/soa/nvocc/:id" element={<Guard module="soa"><SettlementDetailPage /></Guard>} />
          {/* final decisions: on RKS and Kinetic (KR5) the SOA reports are a tab of the SOA page */}
          <Route path="/soa/reports" element={rksLook ? <Navigate to="/soa?tab=reports" replace /> : <Guard module="soa"><><SoaPage /></></Guard>} />
          <Route path="/soa/party/:kind/:id" element={<Guard module="soa"><><PartyStatement /></></Guard>} />
          <Route path="/soa/statement/:id" element={<Guard module="soa"><><StatementPage /></></Guard>} />
          <Route path="/soa/statement/:id/booking/:shipId" element={<Guard module="soa"><><StatementBookingPage /></></Guard>} />
          <Route path="/soa/:agentId/:month" element={<Guard module="soa"><>{soaSheet ? <RksSoaPage /> : <SoaMonthPage />}</></Guard>} />
          <Route path="/freight/new" element={<Navigate to="/freight" replace />} />
          {/* 18 Dec tidy-up: Kinetic has no quotations (removed with the RKS screens), so an old link opens Freight forwarding */}
          <Route path="/freight/quotations" element={kind === 'kinetic' ? <Navigate to="/freight" replace /> : <Navigate to="/enquiries" replace />} />
          <Route path="/freight/rate-cards" element={<Guard module="freight"><><RateCardsAdminOnly /></></Guard>} />
          <Route path="/freight/:id" element={<Guard module="freight"><FfDetailPage /></Guard>} />
          <Route path="/mnr-tracking" element={<Guard module="freight"><MnrHome /></Guard>} />
          {/* 18 Dec (Siddharth): a booking opened from MNR shows only its MNR dates and container info, styled like the booking page */}
          {kind === 'kinetic' && <Route path="/mnr-tracking/nvocc/:id" element={<Guard module="nvocc"><KlMnrBookingPage /></Guard>} />}
          <Route path="/mnr-tracking/:id" element={<Guard module="freight"><MnrOneBooking /></Guard>} />
          <Route path="/mnr" element={kind === 'kinetic' ? <MovedTo path="/free-days" tab="repairs" /> : <Guard module="mnr"><MnrPage /></Guard>} />
          <Route
            path="/mnr/container-report"
            element={
              <Guard module="mnr">
                <ContainerPositionReportPage />
              </Guard>
            }
          />
          <Route path="/accounts" element={<Guard module="accounts"><><AccountsPage /></></Guard>} />
          {/* 22 Dec (Siddharth): RKS invoices are final only after Seema, Siddharth and Capt. Khurana approve them here */}
          <Route path="/local-charges" element={kind === 'rks' || kind === 'kinetic' ? <LocalChargesPage /> : <Navigate to="/home" replace />} />
          <Route path="/local-charges/lines" element={kind === 'kinetic' ? <LineLocalChargesPage /> : <Navigate to="/local-charges" replace />} />
          <Route path="/local-charges/agent/:agent" element={kind === 'kinetic' ? <LocalChargesPage /> : <Navigate to="/home" replace />} />
          <Route path="/local-charges/customer/:party" element={kind === 'rks' || kind === 'kinetic' ? <LocalChargesPage /> : <Navigate to="/home" replace />} />
          <Route path="/invoice-approvals" element={kind === 'rks' || kind === 'kinetic' ? <Guard module="accounts"><InvoiceApprovalsPage /></Guard> : <Navigate to="/home" replace />} />
          <Route path="/bl-approvals" element={kind === 'kinetic' ? <BlApprovalsPage /> : <Navigate to="/home" replace />} />
          {/* #101: on RKS these two are tabs of Invoicing; the old addresses open the tab */}
          <Route path="/payables" element={rksLook ? <Navigate to="/accounts?tab=payables" replace /> : <Guard module="accounts"><><PayablesPage /></></Guard>} />
          <Route path="/accounts/ageing" element={rksLook ? <Navigate to="/accounts?tab=ageing" replace /> : <Guard module="accounts"><><AgeingPage /></></Guard>} />
          {/* 20 Dec (page plan): RKS has one Inbox on the main menu, Portal requests and Mail and documents as its tabs */}
          <Route path="/inbox" element={kind === 'rks' ? <RksInbox /> : <MailInboxPage />} />
          <Route path="/portal-requests" element={kind === 'rks' ? <Navigate to="/inbox" replace /> : <Guard module="freight">{kind === 'kinetic' ? <RksInboxPage /> : <PortalRequestsPage />}</Guard>} />
          <Route path="/detention" element={<Guard module="tracker"><DetentionOrMnr /></Guard>} />
          <Route path="/master" element={kind === 'kinetic' ? <KlMasterDataPage /> : <Guard module="master"><MasterDataPage /></Guard>} />
          <Route path="/master/parties" element={<Guard module="master"><PartiesMasterPage /></Guard>} />
          <Route path="/master/parties/new" element={<Guard module="master"><AddPartyPage /></Guard>} />
          <Route path="/master/import" element={<Guard module="master"><ImportPage /></Guard>} />
          <Route path="/master/parties/:code" element={<Guard module="master"><PartyDetailPage /></Guard>} />
          <Route path="/master/vendors" element={<Guard module="master"><VendorsHubPage /></Guard>} />
          <Route path="/master/vendors/cfs" element={<Guard module="master"><CfsMasterPage /></Guard>} />
          <Route path="/master/vendors/empty-yards" element={<Guard module="master"><EmptyYardsGroupPage /></Guard>} />
          {/* 20 Dec (page plan, Ameya "Build it"): at RKS Lifecycle steps and Company are Settings tabs */}
          <Route path="/master/lifecycle-steps" element={kind === 'rks' ? <Navigate to="/settings?tab=lifecycle" replace /> : <Guard module="master"><LifecycleStepsMasterPage /></Guard>} />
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
          <Route path="/approvals" element={kind === 'rks' ? <Navigate to="/home" replace /> : kind === 'kinetic' ? <KlApprovalsPage /> : <Guard module="approvals"><ApprovalsPage /></Guard>} />
          <Route path="/requests" element={kind === 'kinetic' ? <MovedTo path="/approvals" tab="requests" /> : <Guard module="approvals"><RequestsPage /></Guard>} />
          <Route path="/customers" element={<Guard module="customers"><CustomersRoot /></Guard>} />
          <Route path="/portal/customer" element={<Navigate to="/customers" replace />} />
          <Route path="/customers/:id" element={<Guard module="customers"><CustomersPage /></Guard>} />
          <Route path="/portal/agent" element={kind === 'kinetic' ? <MovedTo path="/master" tab="agent-logins" /> : <Guard module="agents"><AgentsPage /></Guard>} />
          <Route path="/me" element={<PersonalPage />} />
          {/* Siddharth 174: a staff member's own booking-close requests (RKS only) */}
          {/* Siddharth 35: the KYC form as a normal page, so staff upload without being locked out (RKS only) */}
          <Route path="/my-kyc" element={rksLook ? <KycScreen inApp /> : <Navigate to="/home" replace />} />
          <Route path="/my-requests" element={rksLook ? <Guard module="home"><MyRequestsPage /></Guard> : <Navigate to="/home" replace />} />
          {/* W1: opens only for the one person the weekly check is made for (the database answers nobody else); at Kinetic the other admins get "To put right" there */}
          <Route path="/weekly-check" element={kind === 'rks' || kind === 'kinetic' ? <WeeklyCheckPage /> : <Navigate to="/home" replace />} />
          <Route path="/morning" element={kind === 'rks' || kind === 'kinetic' ? <MorningPage /> : <Navigate to="/home" replace />} />
          {/* E6: every figure and report in one place; Admins only, RKS and Kinetic (the database refuses the rest too, SQL 3706) */}
          <Route path="/everything" element={<Navigate to={kind === 'rks' || kind === 'kinetic' ? '/company' : '/home'} replace />} />
          <Route path="/help" element={<HelpPage />} />
          <Route path="/help/:slug" element={<HelpTopicPage />} />
          <Route path="/people/:id" element={<Guard module="users"><><PersonalPage /></></Guard>} />
          {/* RKS final (251): at RKS (and Kinetic, KR1) the Workbook library and Bin and year close are Settings tabs; the old addresses open them */}
          <Route path="/admin/database" element={rksLook ? <Navigate to="/settings?tab=workbooks" replace /> : <Guard module="users"><AdminDatabasePage /></Guard>} />
          <Route path="/reports" element={<Guard module="reports"><ReportsPage /></Guard>} />
          <Route path="/rates" element={<RatesPage />} />
          <Route path="/quick-booking" element={<QuickBookingPage />} />
          <Route path="/profit" element={<ProfitPage />} />
          <Route path="/money" element={<MoneyPage />} />
          <Route path="/alerts" element={<AlertsPage />} />
          <Route path="/company" element={<CompanyReportPage />} />
          <Route path="/customer-summary" element={<CustomerSummaryPage />} />
          {/* RKS Finance section: RKS only; Admin, or staff with Finance boxes in Detailed access (FinanceGuard turns everyone else away). */}
          <Route path="/finance/*" element={<FinanceSection />} />
          <Route path="/hr" element={kind === 'kinetic' ? <MovedTo path="/admin/users" tab="hr" /> : kind === 'rks' ? <RksHrPage /> : <Guard module="hr"><HrPage /></Guard>} />
          <Route path="/settings" element={<Guard module="settings"><SettingsPage /></Guard>} />
          {/* RKS final (241): the person's own settings, from the profile menu (other companies are sent back to Settings) */}
          <Route path="/my-settings" element={<MySettingsPage />} />
          <Route path="/admin/safety" element={rksLook ? <Navigate to="/settings?tab=bin" replace /> : <Guard module="users"><SafetyPage /></Guard>} />
          <Route path="/admin/users" element={kind === 'kinetic' ? <KlPeoplePage /> : <Guard module="users"><><UsersRolesPage /></></Guard>} />
          <Route path="/master/company" element={kind === 'rks' ? <Navigate to="/settings?tab=company" replace /> : <Guard module="master"><CompanySettingsPage /></Guard>} />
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

/** S3 (4): a company address (kinetic.shippingdesk.in) opened by someone who does not work for that company. Nothing of
    that company is read (every call carries its x-sd-company header, and the database answers nothing). One link
    back: their own company's address, or the picker on www when they have more than one. */
export function WrongAddressScreen({ company, own, onSignOut }: { company: CompanyKind; own: CompanyKind[]; onSignOut: () => void }) {
  const one = own.length === 1 ? own[0] : null
  const href = one ? companyAddressUrl(one, '/') : 'https://www.shippingdesk.in/'
  return (
    <div className="flex min-h-screen items-center justify-center bg-bg px-4">
      <div className="w-full max-w-sm rounded-card border border-line bg-surface p-6 text-center shadow-card">
        <h1 className="text-base font-semibold text-heading">No access</h1>
        <p className="mt-2 text-sm text-muted">You do not have access to {PORTAL_SITES[company].name}.</p>
        <a href={href} className="mt-4 inline-block rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-ink">
          {one ? `Go to ${PORTAL_SITES[one].name}` : 'Choose your company'}
        </a>
        <div>
          <button onClick={onSignOut} className="mt-4 text-xs font-medium text-link hover:underline">Sign out</button>
        </div>
      </div>
    </div>
  )
}

/** 18 Dec (shared): the company list could not be read (network or server error). Retry reads it again. */
function CompaniesLoadFailed({ onSignOut }: { onSignOut: () => void }) {
  const retry = () => {
    useAuthStore.setState({ companiesLoading: true, companiesError: null })
    void useAuthStore.getState().loadCompanies()
  }
  return (
    <div className="flex min-h-screen items-center justify-center bg-bg px-4">
      <div className="w-full max-w-sm rounded-card border border-line bg-surface p-6 text-center shadow-card" role="alert">
        <h1 className="text-base font-semibold text-heading">Could not load your companies</h1>
        <p className="mt-2 text-sm text-muted">The list of companies you work for did not load. Check your connection and try again.</p>
        <button onClick={retry} className="mt-4 inline-block rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-ink">Try again</button>
        <div>
          <button onClick={onSignOut} className="mt-4 text-xs font-medium text-link hover:underline">Sign out</button>
        </div>
      </div>
    </div>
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

/**
 * Sweep 18 Dec: one login open on two devices in two companies (Kinetic here, RKS there) moves the one saved
 * "active company" behind this screen's back, and the database then quietly answers for the other company: Kinetic
 * settings read empty and number counters show 0. Checking only when the tab comes back to the front missed it while
 * both screens stay open, so the check also runs on a page change, at most once every 20 seconds.
 */
function CompanyWallOnPageChange() {
  const { pathname } = useLocation()
  const last = useRef(Date.now()) // not on first load: sign-in has just set the company itself
  useEffect(() => {
    if (Date.now() - last.current < 20_000) return
    last.current = Date.now()
    void guardCompanyWall()
  }, [pathname])
  return null
}
