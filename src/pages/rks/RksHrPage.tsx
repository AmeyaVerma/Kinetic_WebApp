import { useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { PendingApprovalsTab } from '../admin/UsersRolesPage'
import { PageHeader } from '../../components/ui/PageHeader'
import { Tabs } from '../../components/ui/Tabs'
import { Badge } from '../../components/ui/Badge'
import { LockPage } from '../../components/ui/LockPage'
import { Loading } from '../../components/ui/Loading'
import { RksEmployees } from '../../components/admin/RksEmployees'
import { SalaryRunsTab } from '../../components/admin/RksPeopleSalary'
import { AccessTab } from '../../components/admin/AccessTab'
import { AttendanceTab, AgreementsPanel } from '../../components/admin/RksHr'
import { useAccess } from '../../lib/access'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'

/**
 * RKS HR (19 Dec, Ameya: "add a hr tab below the master data, it should have People and salary, employeement agreement etc. the absent +
 * present days with a calender for every month ... salary will be calculated here and shown as paid with the transaction matching. it can
 * also have the add people and kyc"). People, Salary and Add people and KYC moved here from People and Permissions (now Permissions).
 * Who (Ameya: "admin + chitra ma'am"): Admins and the box hr.rks.view / hr.rks.use (SQL 2050); the database enforces it (rks_salary_ok).
 * Add people and KYC (inviting a login, the require-KYC switch, maintenance mode) stays Admin only.
 */
const TABS = ['people', 'attendance', 'salary', 'agreements', 'access', 'signups'] as const
type TabKey = (typeof TABS)[number]

export function RksHrPage() {
  const user = useCurrentUser()
  const previewAs = useAuthStore((s) => s.previewAs)
  const access = useAccess()
  const admin = user?.role === 'admin' && !previewAs
  const [params, setParams] = useSearchParams()
  const raw = params.get('tab') as TabKey | null
  const tab: TabKey = raw && TABS.includes(raw) && ((raw !== 'access' && raw !== 'signups') || admin) ? raw : 'people'
  const pending = useAuthStore((s) => s.pendingSignups)
  const fetchPending = useAuthStore((s) => s.fetchPendingSignups)
  useEffect(() => { if (admin) void fetchPending() }, [admin, fetchPending])
  const setTab = (k: string) => { const q = new URLSearchParams(params); q.set('tab', k); setParams(q, { replace: true }) }

  if (!admin && !access.loaded) return <Loading />
  if (!admin && !access.can('hr.rks.view')) return <LockPage title="HR" what="HR" />
  return (
    <div className="space-y-5">
      <PageHeader title="HR" subtitle="Everyone who works for the company, with or without an ERP login: profile, KYC, agreements, attendance and salary. Ticks and sign-in rules are on Permissions." actions={<Badge tone="info" label={admin ? 'Admin and HR' : 'HR'} />} />
      <Tabs
        tabs={[
          { key: 'people', label: 'People' },
          { key: 'attendance', label: 'Attendance' },
          { key: 'salary', label: 'Salary' },
          { key: 'agreements', label: 'Agreements' },
          ...(admin ? [{ key: 'access', label: 'Add people and KYC' }] : []),
          // 20 Dec (page plan, Ameya "Build it"): sign-up approvals moved here from Permissions, so adding a person is one place. Admin only.
          ...(admin ? [{ key: 'signups', label: 'Sign-ups waiting', badge: pending.length || undefined }] : []),
        ]}
        active={tab}
        onChange={setTab}
      />
      {tab === 'people' && <RksEmployees hr />}
      {tab === 'attendance' && <AttendanceTab />}
      {tab === 'salary' && <SalaryRunsTab />}
      {tab === 'agreements' && <AgreementsPanel />}
      {tab === 'access' && admin && <AccessTab noMaintenance />}
      {tab === 'signups' && admin && <PendingApprovalsTab />}
    </div>
  )
}
