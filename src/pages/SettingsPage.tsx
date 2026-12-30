import { LoginCodeSection } from '../components/settings/LoginCodeSection'
import { passwordProblem } from '../lib/password'
import { StaffTermsTab } from '../components/admin/StaffTermsTab'
import { SystemHealthTab } from '../components/admin/SystemHealthTab'
import { ErrorLogTab } from '../components/admin/ErrorLogTab'
import { ExportLogTab } from '../components/admin/ExportLogTab'
import { DevicesSection } from '../components/settings/DevicesSection'
import { useEffect, useState } from 'react'
import { useSearchParams, Link, Navigate } from 'react-router-dom'
import { User, ShieldCheck, Sun, Moon, Monitor, Hash, Building2, Bell, Plug } from 'lucide-react'
import { Card, CardHeader } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { useAuthStore, useCurrentUser } from '../store/useAuthStore'
import { useUiStore } from '../store/useUiStore'
import { staffLabel } from '../lib/rbac'
import { FxRatesSection } from '../components/settings/FxRatesSection'
import { SecurityPolicySection } from '../components/settings/SecurityPolicySection'
import { ZohoConnectionSection } from '../components/settings/ZohoConnectionSection'
import { ZohoCleanupPanel } from '../components/settings/ZohoCleanupPanel'
import { AgentPapersSection } from '../components/settings/AgentPapersSection'
import { OwnPortsSection } from '../components/settings/OwnPortsSection'
import { InvoiceIdentitySection } from '../components/settings/InvoiceIdentitySection'
import { OptionListsSection } from '../components/settings/OptionListsSection'
import { TwoFactorSection } from '../components/settings/TwoFactorSection'
import { WorkspaceSection } from '../components/settings/WorkspaceSection'
import { useTicksOn, useRksLook, useCompanyKind, rksLook } from '../lib/company'
import { KlSettingsSection } from '../components/kinetic/KlSettingsSection'
import { KlMailTemplatesSettings } from '../components/kinetic/KlMailTemplatesSettings'
import { KlNumberPreviews } from '../components/kinetic/KlNumberPreviews'
import { MaintenanceCard } from '../components/admin/MaintenanceCard'
import { useAccess } from '../lib/access'
import { PageHeader } from '../components/ui/PageHeader'
import { Tabs, GroupedTabs } from '../components/ui/Tabs'
import { AdminOnlyTag } from '../components/ui/AdminOnlyTag'
import { PhoneNotifications } from '../components/settings/PhoneNotifications'
import { CfsMailSettings } from '../components/master/CfsMailSettings'
import { BlCheckRulesSection } from '../components/settings/BlCheckRulesSection'
import { BlLayoutHintsSection } from '../components/settings/BlLayoutHintsSection'
import { BlLearnedSection } from '../components/settings/BlLearnedSection'
import { BlSyncAllSection } from '../components/settings/BlSyncAllSection'
import { DocsRequiredSection } from '../components/settings/DocsRequiredSection'
import { supabase } from '../lib/supabaseClient'
import type { ThemeMode } from '../store/useUiStore'
import { SafetyPage } from './admin/SafetyPage'
import { CompanySettingsPage } from './admin/CompanySettingsPage'
import { LifecycleStepsMasterPage } from './master/LifecycleStepsMasterPage'
import { RecycleList } from '../components/invoicing/RecycleList'
import { ActivityTab } from '../components/admin/ActivityTab'
import { AuditTrailTab } from '../components/admin/AuditTrailTab'
import { OutboxTab } from '../components/admin/OutboxTab'
import { AdminDatabasePage } from './AdminDatabasePage'
import { ProblemReportsTab } from '../components/settings/ProblemReportsTab'
import { GstinLookupSetting } from '../components/masters/GstinLookupSetting'
import { KycBlockSwitch } from '../components/kyc/KycBlock'
import { withThemeFlow } from '../lib/motionKit'

const inputCls =
  'w-full rounded-input border border-border bg-surface px-3 py-2 text-fs-body text-text placeholder:text-text-muted focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent'

type TabKey = 'company' | 'zoho' | 'documents' | 'nvocc' | 'numbers' | 'lifecycle' | 'email' | 'integrations' | 'logs' | 'bin' | 'workbooks' | 'problems' | 'health' | 'terms' | 'notifications' | 'appearance' | 'profile' | 'security'
/** RKS final (241): these four are personal and live on My settings at RKS. */
const PERSONAL: TabKey[] = ['profile', 'appearance', 'security', 'notifications']
const SAFETY_KEYS = ['settings.safety_readiness.view', 'settings.safety_bin.view', 'settings.safety_close.view', 'settings.safety_export.view', 'settings.safety_email.view']
/** The five Settings sections (Ameya's UI fixes, 20 Dec). A tab not listed here falls into Other, so none can go missing. */
const SETTINGS_SECTIONS: { title: string; keys: TabKey[] }[] = [
  { title: 'Company and documents', keys: ['company', 'numbers', 'documents', 'email', 'nvocc', 'terms'] },
  { title: 'Lifecycle', keys: ['lifecycle'] },
  { title: 'Connections', keys: ['integrations', 'zoho'] },
  { title: 'Data and safety', keys: ['bin', 'workbooks'] },
  { title: 'Logs and support', keys: ['health', 'logs', 'problems'] },
]

const ALL_TABS: { key: TabKey; label: string; admin: boolean; rksOnly?: boolean; kineticOnly?: boolean; rksFinal?: boolean }[] = [
  { key: 'company', label: 'Company', admin: true },
  // Zoho panel: on RKS the Zoho connection has its own tab next to Company (it was buried under Integrations after the 11 Dec Settings tabs, so Admins could not find it).
  { key: 'zoho', label: 'Zoho Books', admin: true, rksOnly: true },
  // P1: Kinetic's NVOCC rules (kl_settings) and its NVOCC and invoice numbers
  { key: 'nvocc', label: 'NVOCC rules', admin: true, kineticOnly: true },
  { key: 'numbers', label: 'Booking numbers', admin: true },
  // 20 Dec (page plan, Ameya "Build it"): RKS company only. Lifecycle steps moved here from Master data (staff with its Master data box still
  // open it), and one Logs tab holds the error, export, audit and notification logs (audit and outbox were on Permissions).
  { key: 'lifecycle', label: 'Lifecycle steps', admin: false, rksOnly: true },
  { key: 'email', label: 'Email templates', admin: true },
  // 15 Dec (final decisions, part C): the BL reader's rules live here, under Documents
  { key: 'documents', label: 'Documents', admin: true, rksOnly: true },
  // On RKS this tab keeps only the error and export logs (Zoho has its own tab); Kinetic keeps Zoho here.
  { key: 'integrations', label: 'Integrations', admin: true },
  { key: 'logs', label: 'Logs', admin: true, rksOnly: true },
  // RKS final (241, 245): Bin and year close and the Workbook library are Settings tabs at RKS; Problem reports lists "Report a problem".
  { key: 'bin', label: 'Bin and year close', admin: true, rksFinal: true },
  { key: 'workbooks', label: 'Workbook library', admin: true, rksFinal: true },
  { key: 'problems', label: 'Problem reports', admin: true, rksFinal: true },
  { key: 'terms', label: 'Staff terms', admin: true, rksFinal: true },
  { key: 'health', label: 'System health', admin: true, rksFinal: true },
  { key: 'notifications', label: 'Notifications', admin: false },
  { key: 'appearance', label: 'Appearance', admin: false },
  { key: 'profile', label: 'Profile', admin: false },
  // W1: two-step, password and devices have their own tab, so the money pages can send an Admin straight to it.
  { key: 'security', label: 'Security', admin: false },
]

/** Screen 28 (spec): Company, Booking numbers, Email templates, Integrations, Notifications, Appearance and Profile,
 *  plus Security (W1: two-step, password, devices). Staff see Profile, Security, Notifications and Appearance.
 *  The tab is kept in the address (?tab=appearance). */
export function SettingsPage() {
  const user = useCurrentUser()
  const rks = useRksLook()
  const ticks = useTicksOn()
  const access = useAccess()
  // A8: at RKS each of these sections opens by its own key; Kinetic keeps the old rules.
  const may = (key: string, legacy: boolean) => (ticks ? access.can(key) : legacy)
  const isAdmin = user?.role === 'admin'
  const kind = useCompanyKind()
  const kinetic = kind === 'kinetic'
  const rksCo = kind === 'rks'
  // 20 Dec (page plan): deleted invoices sit in Bin and year close at RKS, for Admins and holders of the restore box
  const canRestore = isAdmin || access.can('acc.invoice.restore.use')
  // RKS final (241): at RKS Settings is company settings only. Zoho merges into Integrations, the personal tabs go to My settings,
  // and Bin and year close, Workbook library and Problem reports join as tabs.
  // KR1 (16 Dec): Kinetic = RKS here too (rks is useRksLook(): RKS and Kinetic). Kinetic keeps its own NVOCC rules tab.
  const isRks = rks
  const safetyAny = ticks ? SAFETY_KEYS.some((k) => access.can(k)) : isAdmin
  const tabs = ALL_TABS.filter((t) => {
    if (isRks) {
      if (PERSONAL.includes(t.key) || t.key === 'zoho' || (t.kineticOnly && !kinetic)) return false
      if (t.key === 'lifecycle') return rksCo && (isAdmin || access.can('master.lifecycle_steps.view'))
      if (t.key === 'logs') return isAdmin // Kinetic too (21 Dec, match RKS)
      if (t.key === 'bin') return safetyAny || (rksCo && canRestore)
      return !t.admin || isAdmin
    }
    return !t.rksFinal && (!t.admin || isAdmin) && (!t.rksOnly || rks) && (!t.kineticOnly || kinetic)
  })
  const [params, setParams] = useSearchParams()
  const asked = params.get('tab') as TabKey | null
  const tab: TabKey = asked && tabs.some((t) => t.key === asked) ? asked : isAdmin ? 'company' : isRks ? (tabs[0]?.key ?? 'company') : 'profile'
  const setTab = (k: string) => setParams((p) => { const n = new URLSearchParams(p); n.set('tab', k); return n }, { replace: true })

  if (isRks) {
    // Old links to the personal tabs (and the old Zoho tab) still land in the right place.
    if (asked && PERSONAL.includes(asked)) return <Navigate to={`/my-settings?tab=${asked}`} replace />
    if (asked === 'zoho') return <Navigate to="/settings?tab=integrations" replace />
    if (ticks && !access.loaded) return null
    if (tabs.length === 0) return <Navigate to="/my-settings" replace />
  }

  // Siddharth 139: Settings uses the full page width, the same as every other page
  return (
    <div>
      <PageHeader title="Settings" subtitle={isRks ? 'Company settings. Your own profile, appearance, security and notifications are under My settings in the profile menu.' : isAdmin ? 'Company and personal settings.' : 'Your profile, notifications and appearance.'} />
      {/* W1: warning card for Admins when two-step sign-in is off (for them or for another Admin) */}
      {isRks ? (
        // Ameya's UI fixes (glass design, 20 Dec): Settings in five sections instead of one long row
        <GroupedTabs active={tab} onChange={setTab} label="Settings page" groups={SETTINGS_SECTIONS.map((g) => ({ title: g.title, tabs: tabs.filter((t) => g.keys.includes(t.key)).map((t) => ({ key: t.key, label: t.label })) }))
          .concat([{ title: 'Other', tabs: tabs.filter((t) => !SETTINGS_SECTIONS.some((g) => g.keys.includes(t.key))).map((t) => ({ key: t.key, label: t.label })) }])} />
      ) : <Tabs tabs={tabs.map((t) => ({ key: t.key, label: t.label }))} active={tab} onChange={setTab} />}

      {/* RKS animation: switching section fades the new section in (keyed on the tab, so it replays on each switch) */}
      <div key={tab} className="m-fade mt-5 space-y-5">
        {tab === 'company' && isAdmin && (
          <>
            {/* 20 Dec (page plan, Ameya "Build it"): at RKS the Company page itself is this tab (it was a Master data tile) */}
            {rksCo ? <CompanySettingsPage embedded /> : <CompanyCard rks={rks} />}
            {/* Zoho panel: a pointer from the first tab Admins see, so the Zoho connection is one tap away */}
            {rks && <ZohoPointerCard onOpen={() => setTab(isRks ? 'integrations' : 'zoho')} />}
            {/* 138: at RKS the invoice identity (LUT, invoice address, bank, terms) lives on the one Company page */}
            {!rks && may('settings.invoice_identity.view', isAdmin) && <InvoiceIdentitySection />}
            {/* 26 Dec (D7): our Dubai company on papers to agents, one record for RKS and Kinetic */}
            {(rksCo || kinetic) && <AgentPapersSection />}
            {/* 26 Dec: Nhava Sheva, Mundra and what an Admin adds. No outside agent there */}
            {kinetic && <OwnPortsSection />}
            {/* 7 Dec (Phase 22): at RKS the exchange rates live in Accounts */}
            {!rks && may('acc.fx_rate_k.view', false) && <FxRatesSection />}
            {/* 7 Dec (Phase 26): Option lists hold the MNR damage codes, Kinetic's; RKS does not show them. */}
            {!rks && <OptionListsSection />}
            {/* KP2: the maintenance switch for a company without the RKS look (RKS has it under Data and safety) */}
            {!rks && may('settings.maintenance.use', isAdmin) && <MaintenanceCard />}
            {/* Siddharth 141: at RKS the sign-in policy moved to the one Security place (the Security tab below); the Workspace card is back here. */}
            {/* RKS final (241): with Security on My settings, the company's sign-in policy is a company setting again. */}
            <SecurityPolicySection />
            {/* RKS final (More automation): Admin switch for Part E's online GSTIN lookup, off by default (SQL 1182; hidden until it is applied) */}
            {isRks && <GstinLookupSetting />}
            {/* 1510 (change 5): Admin switch for the block on Partial or No KYC, off by default */}
            {isRks && <KycBlockSwitch />}
            {/* RKS final (241): the Workspace card repeats the Company screen, so RKS drops it (Celebrations moved to Appearance). */}
            {!isRks && <WorkspaceSection />}
          </>
        )}
        {/* Zoho panel: RKS Zoho connection, Admin only (0833 makes the Zoho keys Admin-only at RKS, and the database still guards the data and the function).
            Shown to every Admin even if the server's key list leaves settings.zoho.view out, so the panel cannot vanish for the person who has to connect it. */}
        {tab === 'zoho' && rks && isAdmin && (
          <>
            <ZohoConnectionSection />
            <ZohoCleanupPanel />
          </>
        )}
        {tab === 'nvocc' && isAdmin && kinetic && <div className="space-y-4"><KlSettingsSection /></div>}
        {tab === 'numbers' && isAdmin && <BookingNumbersSection />}
        {tab === 'email' && isAdmin && <CfsMailSettings />}
        {/* Part 7 (18 Dec): Kinetic's CRO, arrival notice and DO mails, opened from an NVOCC booking's Send menu */}
        {tab === 'email' && isAdmin && kinetic && <KlMailTemplatesSettings />}
        {tab === 'documents' && isAdmin && rks && <div className="space-y-4"><DocsRequiredSection /><BlCheckRulesSection /><BlSyncAllSection /><BlLayoutHintsSection /><BlLearnedSection /></div>}
        {tab === 'integrations' && isAdmin && (
          <>
            {/* RKS final (241): Zoho Books lives here at RKS, so Zoho is in one place. */}
            {isRks && (
              <>
                <ZohoConnectionSection />
                <ZohoCleanupPanel />
              </>
            )}
            {/* R1 (8 Dec): the Zoho connection is Admin only, page and data */}
            {/* W1: Zoho sync waits for an Admin's two-step code */}
            {!rks && may('settings.zoho.view', isAdmin) && (
              <>
                <ZohoConnectionSection />
                <ZohoCleanupPanel />
              </>
            )}
            {!isRks && may('settings.error_log.view', isAdmin) && <ErrorLogTab />}
            {!isRks && may('settings.export_log.view', isAdmin) && <ExportLogTab />}
          </>
        )}
        {tab === 'logs' && isRks && isAdmin && (
          <>
            {/* F66: one Activity list, first; the old list (signing, bulk imports) stays for Kinetic and Fedrex */}
            {rks ? <ActivityTab /> : <AuditTrailTab />}
            {may('settings.error_log.view', isAdmin) && <ErrorLogTab />}
            {may('settings.export_log.view', isAdmin) && <ExportLogTab />}
            <OutboxTab />
          </>
        )}
        {tab === 'lifecycle' && rksCo && <LifecycleStepsMasterPage embedded />}
        {tab === 'bin' && isRks && safetyAny && <SafetyPage embedded />}
        {tab === 'bin' && rksCo && canRestore && <Card className="overflow-hidden"><RecycleList onRestored={() => undefined} /></Card>}
        {/* F142 (25 Dec): RKS's maintenance switch sits with the safety settings, away from the Save buttons of the Company tab */}
        {tab === 'bin' && rksCo && isAdmin && <MaintenanceCard />}
        {tab === 'workbooks' && isRks && isAdmin && <AdminDatabasePage embedded />}
        {tab === 'terms' && isRks && isAdmin && <StaffTermsTab />}
        {tab === 'health' && isRks && isAdmin && <SystemHealthTab />}
        {tab === 'problems' && isRks && isAdmin && <ProblemReportsTab />}
        {tab === 'notifications' && (
          <SectionCard icon={Bell} title="Notifications">
            <p className="mb-3 text-fs-body text-text-muted">Alerts arrive in the bell at the top. Turn on phone alerts here to get them when the app is closed.{isAdmin ? '' : ' Money alerts are never sent to staff.'}</p>
            <PhoneNotifications />
          </SectionCard>
        )}
        {tab === 'appearance' && <AppearanceSection />}
        {tab === 'profile' && <ProfileSection />}
        {tab === 'security' && (
          <>
            <SecuritySection />
            <DevicesSection />
            {/* Siddharth 141: one Security place on RKS. The Admin's sign-in policy sits under their own sign-in settings, not in Users and Permissions. */}
            {rks && isAdmin && <SecurityPolicySection />}
          </>
        )}
      </div>
    </div>
  )
}

/** Company tab: the identity lives on the company page (legal name, GSTIN, address, logos); this card says what is where. */
function CompanyCard({ rks }: { rks?: boolean }) {
  return (
    <SectionCard icon={Building2} title="Company" tag={<AdminOnlyTag />}>
      <p className="text-fs-body text-text-2">{rks ? 'Everything about the company is on one page: legal name, GSTIN, PAN, LUT number, addresses, invoice details, bank and terms, logos and stamps.' : 'Legal name, GSTIN, address, financial year, currencies and logos are kept on the company page.'}</p>
      <Link to="/master/company" className="mt-3 inline-block rounded-btn border border-border px-3 py-1.5 text-fs-body font-medium text-accent hover:bg-surface-head">Open company details</Link>
    </SectionCard>
  )
}

/** Zoho panel: short card on Settings > Company (RKS) that opens the Zoho Books tab. */
function ZohoPointerCard({ onOpen }: { onOpen: () => void }) {
  return (
    <SectionCard icon={Plug} title="Zoho Books" tag={<AdminOnlyTag />}>
      <p className="text-fs-body text-text-2">Connect Zoho Books, reload taxes, items and contacts from Zoho, and approve contact links and cost accounts.</p>
      <button type="button" onClick={onOpen} className="mt-3 inline-block rounded-btn border border-border px-3 py-1.5 text-fs-body font-medium text-accent hover:bg-surface-head">Open Zoho connection</button>
    </SectionCard>
  )
}

/** Booking numbers tab: how a booking number is made (prefix + financial year + running number). The database gives the number. */
function BookingNumbersSection() {
  const [prefix, setPrefix] = useState<string | null>(null)
  const [last, setLast] = useState<number | null | undefined>(undefined)
  // Part 8 (18 Dec): the fallback prefix follows the company itself (RKSF only at RKS). useRksLook() is also true at Kinetic,
  // so Kinetic showed RKSF while its setting was being read. Kinetic gets one preview card per series (KlNumberPreviews).
  const kind = useCompanyKind()
  const now = new Date()
  const y = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1
  const fy = `${String(y).slice(2)}${String(y + 1).slice(2)}`
  useEffect(() => {
    let live = true
    void supabase.from('company_settings').select('ff_booking_series').maybeSingle().then(({ data }) => {
      if (live) setPrefix(((data as { ff_booking_series?: string | null } | null)?.ff_booking_series ?? '').trim() || (kind === 'rks' ? 'RKSF' : 'KLF'))
    })
    // 135: the preview reads the live counter (the same one the database numbers bookings from); a draft never takes a number
    void supabase.from('document_sequences').select('last_value').eq('series', 'ff_shipment').eq('fy_code', fy).maybeSingle().then(({ data, error }) => {
      if (live) setLast(error ? null : Number((data as { last_value?: number } | null)?.last_value ?? 0))
    })
    return () => { live = false }
  }, [kind, fy])
  const nextNo = last === undefined || last === null ? 1 : last + 1
  if (kind === 'kinetic') return (
    <SectionCard icon={Hash} title="Numbers" tag={<AdminOnlyTag />}>
      <p className="mb-3 text-fs-body text-text-2">The next number of each series, read from the same counters the database numbers from. A number is given once and never changes.</p>
      <KlNumberPreviews isAdmin />
    </SectionCard>
  )
  return (
    <SectionCard icon={Hash} title="Booking numbers" tag={<AdminOnlyTag />}>
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label="Prefix" value={prefix ?? '…'} mono />
        <Field label="Financial year" value={fy} mono />
        <Field label="Running number" value="6 digits, restarts each April" />
      </dl>
      <p className="mt-4 text-fs-body text-text-2">
        {last === null
          ? <>The next number could not be read just now. Numbers look like <span className="font-mono text-text">{prefix ?? ''}{fy}000001</span>.</>
          : <>Next booking number: <span className="font-mono text-text">{last === undefined ? '…' : `${prefix ?? ''}${fy}${String(nextNo).padStart(6, '0')}`}</span>{last !== undefined && <> ({last} given so far this year).</>}</>}
        {' '}The number is given only when a booking is confirmed (drafts have none), and it never changes.
      </p>
    </SectionCard>
  )
}

function SectionCard({
  icon: Icon,
  title,
  children,
  tag,
}: {
  icon: typeof User
  title: string
  children: React.ReactNode
  tag?: React.ReactNode
}) {
  return (
    <Card>
      <CardHeader
        tag={tag}
        title={
          <span className="flex items-center gap-2">
            <Icon size={16} className="text-accent" />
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
  const rks = useRksLook()
  if (!user) return null
  return (
    <SectionCard icon={User} title="Profile">
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Full name" value={user.name} />
        <Field label="Email" value={user.email} />
        <Field label="Role" value={staffLabel(user.role, rks)} />
        <Field label="Status" value={user.status} />
      </dl>
      <PhoneField userId={user.id} />
      <p className="mt-4 text-xs text-muted">
        Name and role changes are managed by an Admin under {rks ? 'People and Permissions' : 'Users and Roles'}.
      </p>
    </SectionCard>
  )
}

/** Siddharth 140: the person's own phone number (profiles.phone, SQL 0870). Before 0870 is run the box says it cannot be saved yet. */
function PhoneField({ userId }: { userId: string }) {
  const [phone, setPhone] = useState('')
  const [saved, setSaved] = useState('')
  const [ready, setReady] = useState<boolean | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    void supabase.from('profiles').select('phone').eq('id', userId).maybeSingle().then(({ data, error }) => {
      if (!live) return
      if (error) { setReady(false); return }
      const v = ((data as { phone?: string | null } | null)?.phone ?? '').trim()
      setPhone(v); setSaved(v); setReady(true)
    })
    return () => { live = false }
  }, [userId])
  const clean = phone.trim()
  const valid = clean === '' || /^\+?[0-9 ()-]{6,20}$/.test(clean)
  const save = async () => {
    if (!valid) return
    setBusy(true); setMsg(null)
    const { error } = await supabase.from('profiles').update({ phone: clean || null }).eq('id', userId)
    setBusy(false)
    if (error) { setMsg({ ok: false, text: 'The phone number could not be saved. Try again, or ask an Admin.' }); return }
    setSaved(clean); setMsg({ ok: true, text: 'Phone number saved.' })
  }
  return (
    <div className="mt-4 border-t border-border pt-4">
      <label htmlFor="profile-phone" className="text-fs-caption font-medium text-text-muted">Phone</label>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <input
          id="profile-phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          value={phone}
          disabled={ready === false}
          onChange={(e) => { setPhone(e.target.value); setMsg(null) }}
          placeholder="+91 98200 12345"
          aria-invalid={!valid || undefined}
          className={`${inputCls} max-w-xs`}
        />
        <Button size="sm" disabled={busy || ready !== true || !valid || clean === saved} onClick={() => void save()}>{busy ? 'Saving…' : 'Save phone'}</Button>
      </div>
      {!valid && <p className="mt-1 text-xs text-danger">Use digits, spaces, brackets or a dash, with an optional + in front (6 to 20 characters).</p>}
      {ready === false && <p className="mt-1 text-xs text-muted">The phone number can be saved once the database update for it is in place.</p>}
      {msg && <p className={`mt-1 text-xs ${msg.ok ? 'text-success' : 'text-danger'}`}>{msg.text}</p>}
    </div>
  )
}

function Field({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <dt className="text-fs-caption font-medium text-text-muted">{label}</dt>
      <dd className={`mt-0.5 text-fs-body text-text ${mono ? 'font-mono' : ''}`}>{value}</dd>
    </div>
  )
}

function SecuritySection() {
  return (
    <div className="space-y-5">
      <LoginCodeSection />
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
              return <p className="mt-1 text-xs text-muted" aria-live="polite">Strength: <span className={n <= 1 ? 'text-er' : n <= 3 ? 'text-wa' : 'text-success'}>{label}</span></p>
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
        {error && <p className="text-xs text-danger">{error}</p>}
        {info && <p className="text-xs text-success">{info}</p>}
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

const MODES: { mode: ThemeMode; label: string; hint: string; Icon: typeof Sun }[] = [
  { mode: 'light', label: 'Light', hint: 'Light pages for a bright room.', Icon: Sun },
  { mode: 'dark', label: 'Dark', hint: 'Dark pages for low light.', Icon: Moon },
  { mode: 'auto', label: 'Same as computer', hint: 'Follows your computer or phone setting.', Icon: Monitor },
]

/** Appearance (spec section 2): Light, Dark or Same as computer, saved on the person (profiles.theme_pref), so it follows them to any device. */
function AppearanceSection({ celebrations = false }: { celebrations?: boolean }) {
  const { themeMode, setThemeMode, reduceMotion, setReduceMotion, celebrationsEnabled, setCelebrationsEnabled } = useUiStore()
  return (
    <SectionCard icon={Sun} title="Appearance">
      <div role="radiogroup" aria-label="Appearance" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {MODES.map(({ mode, label, hint, Icon }) => (
          <button
            key={mode}
            type="button"
            role="radio"
            aria-checked={themeMode === mode}
            onClick={(e) => { if (mode === themeMode) setThemeMode(mode); else withThemeFlow(() => setThemeMode(mode), e.currentTarget.querySelector('svg'))}}
            className={`flex flex-col items-start gap-1 rounded-card border px-4 py-3 text-left ${themeMode === mode ? 'border-accent bg-accent-tint' : 'border-border hover:bg-surface-head'}`}
          >
            <span className="flex items-center gap-2 text-fs-body font-semibold text-text"><Icon size={15} className={themeMode === mode ? 'text-accent' : 'text-text-muted'} />{label}</span>
            <span className="text-fs-caption text-text-muted">{hint}</span>
          </button>
        ))}
      </div>
      <p className="mt-3 text-fs-caption text-text-muted">Saved on your account, so it is the same on every computer you sign in on.</p>
      <label className="mt-4 flex cursor-pointer items-center justify-between gap-3 border-t border-border pt-4">
        <div>
          <p className="text-fs-body font-medium text-text">Reduce animations</p>
          <p className="text-fs-caption text-text-muted">Makes the lifecycle ship jump straight to its place and stops moving lines.</p>
        </div>
        <input
          type="checkbox"
          className="h-4 w-4 accent-[var(--accent)]"
          checked={reduceMotion}
          onChange={(e) => setReduceMotion(e.target.checked)}
        />
      </label>
      {/* RKS final (241): the Celebrations switch moved here from the Workspace card. */}
      {celebrations && (
        <label className="mt-4 flex cursor-pointer items-center justify-between gap-3 border-t border-border pt-4">
          <div>
            <p className="text-fs-body font-medium text-text">Celebrations</p>
            <p className="text-fs-caption text-text-muted">Play a one-time confetti celebration when a booking finishes its final lifecycle step.</p>
          </div>
          <input type="checkbox" data-testid="celebrations-switch" className="h-4 w-4 accent-[var(--accent)]" checked={celebrationsEnabled} onChange={(e) => setCelebrationsEnabled(e.target.checked)} />
        </label>
      )}
    </SectionCard>
  )
}

const MY_TABS: { key: 'profile' | 'appearance' | 'security' | 'notifications'; label: string }[] = [
  { key: 'profile', label: 'Profile' },
  { key: 'appearance', label: 'Appearance' },
  { key: 'security', label: 'Security' },
  { key: 'notifications', label: 'Notifications' },
]

/** RKS final (241): My settings, opened from the profile menu. The person's own Profile, Appearance (with Celebrations), Security and
 *  Notifications. Other companies keep these on Settings, so there it sends them back. */
export function MySettingsPage() {
  const user = useCurrentUser()
  const kind = useCompanyKind()
  const [params, setParams] = useSearchParams()
  const asked = params.get('tab')
  // Fedrex keeps these here too: its own Settings page holds the company only (fr/016)
  if (!rksLook(kind) && kind !== 'fedrex') return <Navigate to={`/settings?tab=${asked && MY_TABS.some((t) => t.key === asked) ? asked : 'profile'}`} replace />
  const tabs = kind === 'fedrex' ? MY_TABS.filter((t) => t.key !== 'notifications') : MY_TABS // Fedrex sends no alerts to phones
  const tab = tabs.find((t) => t.key === asked)?.key ?? 'profile'
  const setTab = (k: string) => setParams((p) => { const n = new URLSearchParams(p); n.set('tab', k); return n }, { replace: true })
  const isAdmin = user?.role === 'admin'
  return (
    <div>
      <PageHeader title="My settings" subtitle={kind === 'fedrex' ? 'Your profile, appearance and sign-in security.' : 'Your profile, appearance, sign-in security and notifications.'} />
      <Tabs tabs={tabs} active={tab} onChange={setTab} />
      <div className="mt-5 space-y-5">
        {tab === 'profile' && <ProfileSection />}
        {tab === 'appearance' && <AppearanceSection celebrations />}
        {tab === 'security' && (
          <>
            <SecuritySection />
            <DevicesSection />
          </>
        )}
        {tab === 'notifications' && (
          <SectionCard icon={Bell} title="Notifications">
            <p className="mb-3 text-fs-body text-text-muted">Alerts arrive in the bell at the top. Turn on phone alerts here to get them when the app is closed.{isAdmin ? '' : ' Money alerts are never sent to staff.'}</p>
            <PhoneNotifications />
          </SectionCard>
        )}
      </div>
    </div>
  )
}
