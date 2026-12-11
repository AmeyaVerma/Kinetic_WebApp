import { passwordProblem } from '../lib/password'
import { ErrorLogTab } from '../components/admin/ErrorLogTab'
import { ExportLogTab } from '../components/admin/ExportLogTab'
import { DevicesSection } from '../components/settings/DevicesSection'
import { useState } from 'react'
import { User, ShieldCheck, SlidersHorizontal, Sun, Moon } from 'lucide-react'
import { Card, CardHeader } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { useAuthStore, useCurrentUser } from '../store/useAuthStore'
import { useUiStore } from '../store/useUiStore'
import { staffLabel } from '../lib/rbac'
import { FxRatesSection } from '../components/settings/FxRatesSection'
import { SecurityPolicySection } from '../components/settings/SecurityPolicySection'
import { ZohoConnectionSection } from '../components/settings/ZohoConnectionSection'
import { ZohoCleanupPanel } from '../components/settings/ZohoCleanupPanel'
import { InvoiceIdentitySection } from '../components/settings/InvoiceIdentitySection'
import { OptionListsSection } from '../components/settings/OptionListsSection'
import { TwoFactorSection } from '../components/settings/TwoFactorSection'
import { WorkspaceSection } from '../components/settings/WorkspaceSection'
import { useCompanyKind, useTicksOn } from '../lib/company'
import { MaintenanceCard } from '../components/admin/MaintenanceCard'
import { useAccess } from '../lib/access'

const inputCls =
  'w-full rounded-input border border-[#E5E7EB] dark:border-line bg-surface px-3.5 py-2.5 text-sm text-heading placeholder:text-muted focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary'

export function SettingsPage() {
  const user = useCurrentUser()
  const rks = useCompanyKind() === 'rks'
  const ticks = useTicksOn()
  const access = useAccess()
  // A8: at RKS each of these sections opens by its own key; Kinetic keeps the old rules.
  const may = (key: string, legacy: boolean) => (ticks ? access.can(key) : legacy)

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="text-2xl font-bold text-heading">Settings</h1>
      <p className="mt-1 text-sm text-muted">Manage your profile, security, and preferences.</p>

      <div className="mt-6 space-y-5">
        <ProfileSection />
        <SecuritySection />
        <DevicesSection />
        <PreferencesSection />
        {/* 7 Dec (Phase 22): at RKS the exchange rates live in Accounts */}
        {user && !rks && may('acc.fx_rate_k.view', false) && <FxRatesSection />}
        {/* R1 (8 Dec): invoice identity and the Zoho connection are Admin only, page and data */}
        {may('settings.invoice_identity.view', user?.role === 'admin') && <InvoiceIdentitySection />}
        {may('settings.zoho.view', user?.role === 'admin') && <ZohoConnectionSection />}
        {may('settings.zoho.view', user?.role === 'admin') && <ZohoCleanupPanel />}
        {/* 7 Dec (Phase 26): Option lists hold the MNR damage codes, Kinetic's; RKS does not show them. */}
        {user?.role === 'admin' && !rks && <OptionListsSection />}
        {/* KP2: Kinetic gets the same maintenance switch RKS has (RKS keeps it under Users & Roles) */}
        {!rks && may('settings.maintenance.use', user?.role === 'admin') && <MaintenanceCard />}
        {may('settings.error_log.view', user?.role === 'admin') && <ErrorLogTab />}
        {may('settings.export_log.view', user?.role === 'admin') && <ExportLogTab />}
        {/* 7 Dec (Phases 23, 27): at RKS the sign-in security policy and the Workspace card live in Users & Roles. */}
        {user?.role === 'admin' && !rks && <SecurityPolicySection />}
        {user?.role === 'admin' && !rks && <WorkspaceSection />}
      </div>
    </div>
  )
}

function SectionCard({
  icon: Icon,
  title,
  children,
}: {
  icon: typeof User
  title: string
  children: React.ReactNode
}) {
  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <Icon size={16} className="text-primary" />
            {title}
          </span>
        }
      />
      <div className="px-5 pb-5">{children}</div>
    </Card>
  )
}

function ProfileSection() {
  const user = useCurrentUser()
  const rks = useCompanyKind() === 'rks'
  if (!user) return null
  return (
    <SectionCard icon={User} title="Profile">
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Full name" value={user.name} />
        <Field label="Email" value={user.email} />
        <Field label="Role" value={staffLabel(user.role, rks)} />
        <Field label="Status" value={user.status} />
      </dl>
      <p className="mt-4 text-xs text-muted">
        Name and role changes are managed by an Admin under Users &amp; Roles.
      </p>
    </SectionCard>
  )
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-medium text-muted">{label}</dt>
      <dd className="mt-0.5 text-sm text-heading">{value}</dd>
    </div>
  )
}

function SecuritySection() {
  return (
    <div className="space-y-5">
      <TwoFactorSection />
      <PasswordSection />
    </div>
  )
}

function PasswordSection() {
  const user = useCurrentUser()
  const { updatePassword, sendPasswordReset, signOutEverywhere } = useAuthStore()
  const [allBusy, setAllBusy] = useState(false)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [busy, setBusy] = useState(false)
  const [resetBusy, setResetBusy] = useState(false)

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setInfo('')
    const problem = passwordProblem(password)
    if (problem) {
      setError(problem)
      return
    }
    if (password !== confirm) {
      setError('Passwords do not match.')
      return
    }
    setBusy(true)
    const { error } = await updatePassword(password)
    setBusy(false)
    if (error) {
      setError(error)
    } else {
      setInfo('Password updated.')
      setPassword('')
      setConfirm('')
    }
  }

  const emailReset = async () => {
    if (!user) return
    setError('')
    setInfo('')
    setResetBusy(true)
    const { error } = await sendPasswordReset(user.email)
    setResetBusy(false)
    if (error) setError(error)
    else setInfo(`A password-reset link has been sent to ${user.email}.`)
  }

  return (
    <SectionCard icon={ShieldCheck} title="Security">
      <form onSubmit={changePassword} className="space-y-3">
        {/* Hidden username field so browser/Google password managers associate
            the new password with this account when they offer to save it. */}
        <input type="text" name="username" autoComplete="username" value={user?.email ?? ''} readOnly hidden />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-body">New password</label>
            <input
              type="password"
              name="new-password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              minLength={6}
              className={inputCls}
            />
            {password && (() => {
              // G6: a plain strength meter: length, mixed case, digit, symbol
              const n = (password.length >= 8 ? 1 : 0) + (password.length >= 12 ? 1 : 0) + (/[a-z]/.test(password) && /[A-Z]/.test(password) ? 1 : 0) + (/\d/.test(password) ? 1 : 0) + (/[^A-Za-z0-9]/.test(password) ? 1 : 0)
              const label = n <= 1 ? 'Weak' : n <= 3 ? 'Fair' : 'Strong'
              return <p className="mt-1 text-xs text-muted" aria-live="polite">Strength: <span className={n <= 1 ? 'text-er' : n <= 3 ? 'text-wa' : 'text-su'}>{label}</span></p>
            })()}
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-body">Confirm new password</label>
            <input
              type="password"
              name="confirm-password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="••••••••"
              minLength={6}
              className={inputCls}
            />
          </div>
        </div>
        {error && <p className="text-xs text-accent-coral">{error}</p>}
        {info && <p className="text-xs text-primary">{info}</p>}
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Button type="submit" disabled={busy || !password} className="disabled:opacity-50">
            {busy ? 'Saving…' : 'Update password'}
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={emailReset}
            disabled={resetBusy}
            className="disabled:opacity-50"
          >
            {resetBusy ? 'Sending…' : 'Email me a reset link'}
          </Button>
        </div>
      </form>
      <div className="mt-5 border-t border-line pt-4">
        <p className="text-xs font-medium text-body">Sign out everywhere</p>
        <p className="mt-0.5 text-xs text-muted">Ends this session and every other browser or device you are signed in on.</p>
        <Button
          type="button"
          variant="secondary"
          disabled={allBusy}
          onClick={async () => {
            setAllBusy(true)
            await signOutEverywhere()
          }}
          className="mt-2 disabled:opacity-50"
        >
          {allBusy ? 'Signing out…' : 'Sign out everywhere'}
        </Button>
      </div>
    </SectionCard>
  )
}

function PreferencesSection() {
  const { theme, setTheme, reduceMotion, setReduceMotion } = useUiStore()
  return (
    <SectionCard icon={SlidersHorizontal} title="Preferences">
      <div className="space-y-4">
        <div>
          <p className="text-xs font-medium text-body">Theme</p>
          <div className="mt-2 inline-flex rounded-btn border border-line p-1">
            <button
              onClick={() => setTheme('light')}
              className={`flex items-center gap-1.5 rounded-[6px] px-3 py-1.5 text-xs font-medium ${
                theme === 'light' ? 'bg-primary text-primary-ink' : 'text-body hover:bg-surface-2'
              }`}
            >
              <Sun size={13} /> Light
            </button>
            <button
              onClick={() => setTheme('dark')}
              className={`flex items-center gap-1.5 rounded-[6px] px-3 py-1.5 text-xs font-medium ${
                theme === 'dark' ? 'bg-primary text-primary-ink' : 'text-body hover:bg-surface-2'
              }`}
            >
              <Moon size={13} /> Dark
            </button>
          </div>
        </div>
        <label className="flex cursor-pointer items-center justify-between gap-3 border-t border-line pt-4">
          <div>
            <p className="text-xs font-medium text-body">Reduce animations</p>
            <p className="text-[11px] text-muted">Makes the lifecycle ship jump immediately and stops transit dashes.</p>
          </div>
          <input
            type="checkbox"
            className="h-4 w-4 accent-primary"
            checked={reduceMotion}
            onChange={(e) => setReduceMotion(e.target.checked)}
          />
        </label>
      </div>
    </SectionCard>
  )
}
