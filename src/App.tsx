import { useIdleSignOut } from './lib/useIdleSignOut'
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { useEffect, type ReactNode } from 'react'
import { Layout } from './components/layout/Layout'
import { ReportsPage } from './pages/ReportsPage'
import { AccountsPage } from './pages/AccountsPage'
import { NvoccPage } from './pages/NvoccPage'
import { BookingDetailPage } from './pages/BookingDetailPage'
import { ApprovalsPage } from './pages/ApprovalsPage'
import { MnrPage } from './pages/MnrPage'
import { ContainerPositionReportPage } from './pages/mnr/ContainerPositionReportPage'
import { FreightPage } from './pages/FreightPage'
import { FfDetailPage } from './pages/FfDetailPage'
import { CustomersPage } from './pages/CustomersPage'
import { MasterDataPage } from './pages/MasterDataPage'
import { PartiesMasterPage } from './pages/master/PartiesMasterPage'
import { AddPartyPage } from './pages/master/AddPartyPage'
import { PartyDetailPage } from './pages/master/PartyDetailPage'
import { VendorsHubPage } from './pages/master/VendorsHubPage'
import { AgentsMasterPage } from './pages/master/AgentsMasterPage'
import { CfsMasterPage } from './pages/master/CfsMasterPage'
import { EmptyYardsGroupPage } from './pages/master/EmptyYardsGroupPage'
import { HsCodesMasterPage } from './pages/master/HsCodesMasterPage'
import { DocumentFeesMasterPage } from './pages/master/DocumentFeesMasterPage'
import { RequestsPage } from './pages/RequestsPage'
import { VesselsMasterPage } from './pages/master/VesselsMasterPage'
import { VesselDetailPage } from './pages/master/VesselDetailPage'
import { AddVesselPage } from './pages/master/AddVesselPage'
import { ContainersHubPage } from './pages/master/ContainersHubPage'
import { ContainersMasterPage } from './pages/master/ContainersMasterPage'
import { ContainerDetailPage } from './pages/master/ContainerDetailPage'
import { EmptyDepotsMasterPage } from './pages/master/EmptyDepotsMasterPage'
import { AddEmptyDepotPage } from './pages/master/AddEmptyDepotPage'
import { EmptyDepotDetailPage } from './pages/master/EmptyDepotDetailPage'
import { PortsHubPage } from './pages/master/PortsHubPage'
import { MiscellaneousHubPage } from './pages/master/MiscellaneousHubPage'
import { SurveyorsMasterPage } from './pages/master/SurveyorsMasterPage'
import { ChasMasterPage } from './pages/master/ChasMasterPage'
import { PackageTypesMasterPage } from './pages/master/PackageTypesMasterPage'
import { UnitsOfMeasurementMasterPage } from './pages/master/UnitsOfMeasurementMasterPage'
import { LifecycleStepsMasterPage } from './pages/master/LifecycleStepsMasterPage'
import { LinesMasterPage } from './pages/master/LinesMasterPage'
import { InvoiceItemsMasterPage } from './pages/master/InvoiceItemsMasterPage'
import { CurrenciesMasterPage } from './pages/master/CurrenciesMasterPage'
import { SeaPortsMasterPage } from './pages/master/SeaPortsMasterPage'
import { AddSeaPortPage } from './pages/master/AddSeaPortPage'
import { SeaPortDetailPage } from './pages/master/SeaPortDetailPage'
import { IcdsMasterPage } from './pages/master/IcdsMasterPage'
import { AddIcdPage } from './pages/master/AddIcdPage'
import { IcdDetailPage } from './pages/master/IcdDetailPage'
import { AirPortsMasterPage } from './pages/master/AirPortsMasterPage'
import { AddAirPortPage } from './pages/master/AddAirPortPage'
import { AirPortDetailPage } from './pages/master/AirPortDetailPage'
import { AgentsPage } from './pages/AgentsPage'
import { HrPage } from './pages/HrPage'
import { LoginPage } from './pages/LoginPage'
import { ResetPasswordPage } from './pages/ResetPasswordPage'
import { QuotationsPage } from './pages/QuotationsPage'
import { RksAgentsPage } from './pages/RksAgentsPage'
import { SoaPage } from './pages/soa/SoaPage'
import { KycScreen } from './pages/KycScreen'
import { tabOfPath, useTabAccess } from './lib/tabAccess'
import { SoaMonthPage } from './pages/soa/SoaMonthPage'
import { RateCardsPage } from './pages/RateCardsPage'
import { HomePage } from './pages/HomePage'
import { TrackerPage } from './pages/TrackerPage'
import { MfaGate } from './components/auth/MfaGate'
import { CompanyChooserPage } from './pages/CompanyChooserPage'
import { SettingsPage } from './pages/SettingsPage'
import { ExternalPortal } from './pages/ExternalPortal'
import { UsersRolesPage } from './pages/admin/UsersRolesPage'
import { CompanySettingsPage } from './pages/admin/CompanySettingsPage'

// Lazy: pulls in @react-pdf/renderer. Admin-only build harness -- no reason
// for it to sit in the main bundle.

import { guardCompanyWall, useAuthStore, useCurrentUser } from './store/useAuthStore'
import { KINETIC_ONLY_PATHS, useCompanyKind } from './lib/company'
import { effectiveAccess, isExternal, LANDING, type ModuleKey } from './lib/rbac'

/** Gate a route by module access — redirect to the user's landing if denied. */
function Guard({ module, children }: { module: ModuleKey; children: ReactNode }) {
  const user = useCurrentUser()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const kind = useCompanyKind()
  const location = useLocation()
  const tabs = useTabAccess()
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />
  // RKS has no carrier, container, HR or agent modules: those paths never open there, even by typing the address.
  if (kind === 'rks' && KINETIC_ONLY_PATHS.some((p) => location.pathname === p || location.pathname.startsWith(p + '/'))) {
    return <Navigate to="/home" replace />
  }
  const role = viewAsRole ?? user.role
  const overrides = viewAsRole ? undefined : user.overrides
  // RKS: a tab that is not ticked for this person is refused here too (Home is always open); the data rules are in the database
  if (tabs.loaded && !tabs(tabOfPath(location.pathname))) return <Navigate to="/home" replace />
  if (effectiveAccess(role, overrides, module) === 'none') {
    return <Navigate to={LANDING[role]} replace />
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
        <p className="text-sm text-muted">Loading…</p>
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
        <Routes>
          <Route path="*" element={<LoginPage />} />
        </Routes>
      </BrowserRouter>
    )
  }

  // Signed in, but an Admin hasn't approved + assigned a role yet
  if (profileStatus === null && !profileLoaded) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg">
        <p className="text-sm text-muted">Loading…</p>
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
        <Routes>
          <Route path="*" element={<ExternalPortal user={user} />} />
        </Routes>
      </BrowserRouter>
    )
  }

  // Internal staff → the ERP shell with per-route guards
  return (
    <MfaGate role={user.role} onSignOut={signOut}>
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<Navigate to={LANDING[user.role]} replace />} />
          <Route path="/login" element={<Navigate to={LANDING[user.role]} replace />} />
          <Route path="/nvocc" element={<Guard module="nvocc"><NvoccPage /></Guard>} />
          <Route path="/nvocc/:id" element={<Guard module="nvocc"><BookingDetailPage /></Guard>} />
          <Route path="/freight" element={<Guard module="freight"><FreightPage /></Guard>} />
          <Route path="/agents" element={<Guard module="rks_agents"><RksAgentsPage /></Guard>} />
          <Route path="/soa" element={<Guard module="soa"><SoaPage /></Guard>} />
          <Route path="/soa/:agentId/:month" element={<Guard module="soa"><SoaMonthPage /></Guard>} />
          <Route path="/freight/quotations" element={<Guard module="freight"><QuotationsPage /></Guard>} />
          <Route path="/freight/rate-cards" element={<Guard module="freight"><RateCardsPage /></Guard>} />
          <Route path="/freight/:id" element={<Guard module="freight"><FfDetailPage /></Guard>} />
          <Route path="/mnr" element={<Guard module="mnr"><MnrPage /></Guard>} />
          <Route
            path="/mnr/container-report"
            element={
              <Guard module="mnr">
                <ContainerPositionReportPage />
              </Guard>
            }
          />
          <Route path="/accounts" element={<Guard module="accounts"><AccountsPage /></Guard>} />
          <Route path="/master" element={<Guard module="master"><MasterDataPage /></Guard>} />
          <Route path="/master/parties" element={<Guard module="master"><PartiesMasterPage /></Guard>} />
          <Route path="/master/parties/new" element={<Guard module="master"><AddPartyPage /></Guard>} />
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
          <Route path="/home" element={<HomePage />} />
          <Route path="/tracker" element={<Guard module="tracker"><TrackerPage /></Guard>} />
          <Route path="/approvals" element={<Guard module="approvals"><ApprovalsPage /></Guard>} />
          <Route path="/requests" element={<Guard module="approvals"><RequestsPage /></Guard>} />
          <Route path="/portal/customer" element={<Guard module="customers"><CustomersPage /></Guard>} />
          <Route path="/portal/agent" element={<Guard module="agents"><AgentsPage /></Guard>} />
          <Route path="/reports" element={<Guard module="reports"><ReportsPage /></Guard>} />
          <Route path="/hr" element={<Guard module="hr"><HrPage /></Guard>} />
          <Route path="/settings" element={<Guard module="settings"><SettingsPage /></Guard>} />
          <Route path="/admin/users" element={<Guard module="users"><UsersRolesPage /></Guard>} />
          <Route path="/master/company" element={<Guard module="master"><CompanySettingsPage /></Guard>} />
          {/* Phase 1 document-engine harness. Admin-only, unlinked. */}
          <Route path="*" element={<Navigate to={LANDING[user.role]} replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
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
