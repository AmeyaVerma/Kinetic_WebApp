import { lazy, type ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { useAccess } from '../../lib/access'
import { useCurrentUser } from '../../store/useAuthStore'
import { NoAccess } from '../../components/cfs/ui'
import { PageLoading } from '../../components/ui/Loading'

const SettingsPage = lazy(() => import('./CfsSettingsPage').then((m) => ({ default: m.CfsSettingsPage })))
const JobOrdersPage = lazy(() => import('./CfsJobOrdersPage').then((m) => ({ default: m.CfsJobOrdersPage })))
const JobOrderPage = lazy(() => import('./CfsJobOrderPage').then((m) => ({ default: m.CfsJobOrderPage })))
const Pipeline = lazy(() => import('./CfsYard').then((m) => ({ default: m.CfsPipelinePage })))
const Port = lazy(() => import('./CfsYard').then((m) => ({ default: m.CfsPortPage })))
const InCfs = lazy(() => import('./CfsYard').then((m) => ({ default: m.CfsInCfsPage })))
const Customs = lazy(() => import('./CfsYard').then((m) => ({ default: m.CfsCustomsPage })))
const Out = lazy(() => import('./CfsOut').then((m) => ({ default: m.CfsOutPage })))
const Empty = lazy(() => import('./CfsOut').then((m) => ({ default: m.CfsEmptyPage })))
const Reports = lazy(() => import('./CfsReportsPage').then((m) => ({ default: m.CfsReportsPage })))
const Invoices = lazy(() => import('./CfsBilling').then((m) => ({ default: m.CfsInvoicesPage })))
const Invoice = lazy(() => import('./CfsBilling').then((m) => ({ default: m.CfsInvoicePage })))
const Bills = lazy(() => import('./CfsBilling').then((m) => ({ default: m.CfsBillsPage })))
const InvoiceApprovals = lazy(() => import('./CfsInvoiceApprovals').then((m) => ({ default: m.CfsInvoiceApprovalsPage })))
const Approvals = lazy(() => import('./CfsF9').then((m) => ({ default: m.CfsApprovalsPage })))
const Bank = lazy(() => import('./CfsBank').then((m) => ({ default: m.CfsBankPage })))
const MastersPage = lazy(() => import('./CfsMastersPage').then((m) => ({ default: m.CfsMastersPage })))
const Dsr = lazy(() => import('./CfsDsrPage').then((m) => ({ default: m.CfsDsrPage })))
const Vessels = lazy(() => import('./CfsVesselsPage').then((m) => ({ default: m.CfsVesselsPage })))
const Finance = lazy(() => import('./CfsFinancePage').then((m) => ({ default: m.CfsFinancePage })))
const ReceiptPrint = lazy(() => import('./CfsReceiptPrint').then((m) => ({ default: m.CfsReceiptPrint })))
const UsersPage = lazy(() => import('./CfsUsersPage').then((m) => ({ default: m.CfsUsersPage })))

/** One gate for every Fedrex screen: the person must hold at least one of the ticks (Admin holds all). The database refuses the data regardless. */
function Need({ any, admin, children }: { any?: string[]; admin?: boolean; children: ReactNode }) {
  const a = useAccess()
  const user = useCurrentUser()
  // Full check #15: an Admin-only page is decided by the role alone, so it never waits on the ticks; while anything is still loading the page shows a loading row, not a blank screen.
  if (admin) return !user ? <PageLoading /> : user.role === 'admin' ? <>{children}</> : <NoAccess what="this page" />
  if (!a.loaded) return <PageLoading />
  return !any || any.some((k) => a.can(k)) ? <>{children}</> : <NoAccess what="this page" />
}

export function CfsRoutes() {
  return (
    <Routes>
      <Route path="settings" element={<Need any={['cfs.settings.view', 'cfs.zoho.view', 'cfs.readiness.view']}><SettingsPage /></Need>} />
      <Route path="job-orders" element={<Need any={['cfs.jo.view']}><JobOrdersPage /></Need>} />
      <Route path="job-orders/:id" element={<Need any={['cfs.jo.view']}><JobOrderPage /></Need>} />
      <Route path="dsr" element={<Need any={['cfs.jo.view', 'cfs.reports.view']}><Dsr /></Need>} />
      <Route path="vessels" element={<Need any={['cfs.masters.view']}><Vessels /></Need>} />
      <Route path="finance" element={<Need any={['cfs.invoices.view', 'cfs.bills.view', 'cfs.bank.view']}><Finance /></Need>} />
      <Route path="pipeline" element={<Need any={['cfs.pipeline.view']}><Pipeline /></Need>} />
      <Route path="port" element={<Need any={['cfs.port.view']}><Port /></Need>} />
      <Route path="in-cfs" element={<Need any={['cfs.incfs.view']}><InCfs /></Need>} />
      <Route path="customs" element={<Need any={['cfs.customs.view']}><Customs /></Need>} />
      <Route path="out" element={<Need any={['cfs.out.view']}><Out /></Need>} />
      <Route path="empty" element={<Need any={['cfs.out.view']}><Empty /></Need>} />
      <Route path="reports" element={<Need any={['cfs.reports.view', 'cfs.unbilled.view']}><Reports /></Need>} />
      <Route path="invoices" element={<Need any={['cfs.invoices.view', 'cfs.notes.view']}><Invoices /></Need>} />
      <Route path="invoices/:id" element={<Need any={['cfs.invoices.view']}><Invoice /></Need>} />
      <Route path="invoices/:id/receipt" element={<Need any={['cfs.invoices.view']}><ReceiptPrint /></Need>} />
      <Route path="bills" element={<Need any={['cfs.bills.view']}><Bills /></Need>} />
      <Route path="invoice-approvals" element={<Need any={['cfs.invoices.view']}><InvoiceApprovals /></Need>} />
      <Route path="approvals" element={<Need any={['cfs.approvals.view']}><Approvals /></Need>} />
      <Route path="bank" element={<Need any={['cfs.bank.view']}><Bank /></Need>} />
      <Route path="masters" element={<Need any={['cfs.masters.view']}><MastersPage /></Need>} />
      <Route path="users" element={<Need admin><UsersPage /></Need>} />
      <Route path="*" element={<Navigate to="/home" replace />} />
    </Routes>
  )
}
