import { RowOpen } from '../../components/ui/RowOpen'
import { Navigate } from 'react-router-dom'
import { useEffect, useState, type FormEvent } from 'react'
import { replay } from '../../lib/motionKit'
import { UserPlus, ShieldCheck, KeyRound, Trash2, Eye, Check, X, UserCheck } from 'lucide-react'
import { Card } from '../../components/ui/Card'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../../components/ui/Button'
import { CsvButton } from '../../components/ui/CsvButton'
import { AuditTrailTab } from '../../components/admin/AuditTrailTab'
import { PortalAccountsTab } from '../../components/admin/PortalAccountsTab'
import { OutboxTab } from '../../components/admin/OutboxTab'
import { LoginHistoryTab } from '../../components/admin/LoginHistoryTab'
import { Badge } from '../../components/ui/Badge'
import { Tabs } from '../../components/ui/Tabs'
import { AccessTab } from '../../components/admin/AccessTab'
import { PersonPermissions } from '../../components/admin/PersonPermissions'
import { RksEmployees } from '../../components/admin/RksEmployees'
import { RksPermissions, useOverviewAllowed } from '../../components/admin/RksPermissions'
import { KlRoleMatrix } from '../../components/admin/KlRoleMatrix'
import { RolesEditor, CompareRoles } from '../../components/admin/RolesEditor'
import { PageHeader } from '../../components/ui/PageHeader'
import { AdminLock } from '../../components/admin/AdminLock'
import { PeopleRoles } from '../../components/admin/PeopleRoles'
import { SecurityPolicySection } from '../../components/settings/SecurityPolicySection'
import { WorkspaceSection } from '../../components/settings/WorkspaceSection'
import { useCompanyKind, useRksLook, useTicksOn } from '../../lib/company'
import { Modal } from '../../components/ui/Modal'
import { Field, Select, TextInput } from '../../components/ui/Field'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import {
  ACCESS_LABEL,
  INTERNAL_ROLES,
  MODULES,
  ROLE_LABELS,
  ROLE_MATRIX,
  effectiveAccess,
} from '../../lib/rbac'
import type { Access } from '../../lib/rbac'
import type { Role } from '../../lib/types'
import type { AppUser } from '../../store/useAuthStore'
import { USER_TONE as STATUS_TONE } from '../../lib/statusTone'
import { useUrlParam } from '../../lib/useUrlState'
import { useInTab } from '../../components/ui/inTab'

const ALL_ROLES: Role[] = [...INTERNAL_ROLES, 'customer', 'agent']

function popTick(e: FormEvent<HTMLDivElement>) {
  const t = e.target
  if (t instanceof HTMLInputElement && t.type === 'checkbox' && t.checked) replay(t, 'm-pop', 320)
}

export function UsersRolesPage() {
  // RKS (19 Dec, Ameya: "change people and permissions to permissions only"): People, Salary and Add people and KYC moved to the HR page
  // (/hr, SQL 2050); this page is Permissions, and opens on the Permissions tab (an old link to a moved tab opens Permissions too).
  const rksCo = useCompanyKind() === 'rks'
  // Ameya (19 Dec): the open tab stays in the address, so a reload keeps it (?sub= when shown inside a merged page's own ?tab=)
  const [tab, setTab] = useUrlParam(useInTab() ? 'sub' : 'tab', rksCo ? 'roles2' : 'people2', (v) => !rksCo || !['people2', 'salary', 'access'].includes(v))
  const rks = useRksLook() // P0: Kinetic uses the RKS people and ticks pages
  const ticks = useTicksOn()
  const kineticCo = useCompanyKind() === 'kinetic'
  const title = rksCo ? 'Permissions' : rks ? 'People and Permissions' : 'Users and Roles' // KR1 (PM answer 4): Kinetic reads 'People and Permissions' too. P11 K20: Kinetic adds its role matrix under Permissions
  const { users, pendingSignups, fetchPendingSignups } = useAuthStore()
  const isAdmin = useCurrentUser()?.role === 'admin'
  // bug 41: the page is Admin only, so show Overview from the start while the server check runs, instead of popping it in late
  const overviewOk = useOverviewAllowed() ?? true

  useEffect(() => {
    fetchPendingSignups()
  }, [fetchPendingSignups])

  if (!isAdmin) return rks ? <AdminLock title={title} what={title} /> : <AdminLock />
  return (
    // RKS animation 57: a permission tick pops the moment it is ticked (nothing for other companies or under reduce motion)
    <div className="space-y-5" onChangeCapture={popTick}>
      <PageHeader title={title} subtitle={rksCo ? 'What each person may see and do, portal logins and sign-in history. Changes take effect at once and are recorded in the audit trail. People, KYC and salary are on HR.' : rks ? 'Each person, their own ticks and the sign-in controls. Changes take effect at once and are recorded in the audit trail. Customers and agents sign in from Portal logins.' : 'Roles per company, single changes for one person with who and when, and the sign-in controls. Changes take effect at once and are recorded in the audit trail. Customers and agents sign in from Portal logins.'} actions={<Badge tone="info" label="Admin only" />} />

      <Tabs
        tabs={[
          ...(rksCo ? [] : [{ key: 'people2', label: 'People' }]),
          { key: 'roles2', label: 'Permissions' },
          ...(rks ? (overviewOk ? [{ key: 'overview', label: 'Overview' }] : []) : [{ key: 'compare2', label: 'Compare roles' }]),
          // 20 Dec (page plan, Ameya "Build it"): at RKS sign-up approvals are on HR (with Add people), and Audit trail and Notification outbox
          // are in Settings > Logs. Permissions keeps ticks, portal logins and sign-in history.
          ...(rksCo ? [] : [{ key: 'pending', label: 'Waiting approval', badge: pendingSignups.length || undefined }]),
          { key: 'portal', label: 'Portal logins' },
          { key: 'logins', label: 'Login history' },
          ...(rks ? [] : [{ key: 'security', label: 'Security' }]),
          ...(rks ? [] : [{ key: 'users', label: 'Older: Users', badge: users.length }]),
          // Siddharth 143: on RKS the tabs are what is still used; adding people, maintenance and KYC checks are in use, so they lose the "Older" label.
          ...(rks && !rksCo ? [{ key: 'access', label: 'Add people and KYC' }] : []),
          ...(rks ? [] : [{ key: 'roles', label: 'Older: Roles & permissions' }]),
          ...(ticks && !rks ? [{ key: 'detailed', label: 'Older: Detailed access' }] : []),
          ...(rksCo ? [] : [{ key: 'audit', label: 'Audit trail', badge: undefined }, { key: 'outbox', label: 'Notification outbox' }]),
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === 'pending' && !rksCo && <PendingApprovalsTab />}
      {rksCo && tab === 'pending' && <Navigate to="/hr?tab=signups" replace />}
      {rksCo && (tab === 'audit' || tab === 'outbox') && <Navigate to="/settings?tab=logs" replace />}
      {tab === 'people2' && !rksCo && (rks ? <RksEmployees /> : <PeopleRoles />)}
      {tab === 'roles2' && (rks ? <div className="space-y-5"><RksPermissions />{kineticCo && <KlRoleMatrix />}</div> : <RolesEditor />)}
      {tab === 'compare2' && !rks && <CompareRoles />}
      {tab === 'overview' && rks && overviewOk && <RksPermissions view="overview" />}
      {tab === 'users' && !rks && <UsersTab />}
      {tab === 'access' && rks && !rksCo && <AccessTab />}
      {tab === 'portal' && <PortalAccountsTab />}
      {tab === 'roles' && !rks && <RolesTab />}
      {tab === 'detailed' && ticks && !rks && <KineticDetailedAccess />}
      {tab === 'audit' && <AuditTrailTab />}
      {tab === 'outbox' && <OutboxTab />}
      {tab === 'logins' && <LoginHistoryTab />}
      {tab === 'security' && !rks && <div className="space-y-5"><SecurityPolicySection /><WorkspaceSection /></div>}
    </div>
  )
}

/* ── KP1: Detailed access for a company that answers by ticks but keeps its roles (Kinetic) ── */
function KineticDetailedAccess() {
  const { users, activeCompanyId, setPreviewAs } = useAuthStore()
  const [open, setOpen] = useState<string | null>(null)
  const staff = users.filter((u) => u.status === 'Active' && u.role !== 'customer' && u.role !== 'agent' && (!activeCompanyId || (u.memberships ?? []).some((m) => m.tenantId === activeCompanyId)))
  const people = staff.map((u) => ({ user_id: u.id, name: u.name, role: u.role }))
  const person = staff.find((u) => u.id === open)
  if (person) {
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-3">
          <button className="text-sm text-link hover:underline" onClick={() => setOpen(null)}>All people</button>
          {person.role !== 'admin' && <Button size="sm" variant="secondary" onClick={() => setPreviewAs({ userId: person.id, name: person.name, role: person.role })}>Preview as {person.name}</Button>}
        </div>
        {person.role === 'admin' || person.role === 'management'
          ? <Card className="p-5 text-sm text-muted">{person.role === 'admin' ? 'An Admin has everything, so there is nothing to tick.' : 'Admin (read-only) cannot be changed here.'}</Card>
          : <PersonPermissions person={{ userId: person.id, name: person.name }} colleagues={people} />}
      </div>
    )
  }
  return (
    <Card className="overflow-x-auto">
      <div className="border-b border-line px-5 py-3"><p className="text-sm font-semibold text-heading">Detailed access</p><p className="text-xs text-muted">Pick a person to tick the pages and functions they may see and use. Roles stay as they are.</p></div>
      <table className="w-full text-left text-sm">
        <tbody>
          {staff.map((u) => (
            <tr key={u.id} className="cursor-pointer border-b border-line last:border-0 hover:bg-surface-2" onClick={() => setOpen(u.id)}>
              <td className="px-5 py-3"><p className="text-[13px] font-medium text-link"><RowOpen onOpen={() => setOpen(u.id)}>{u.name}</RowOpen></p><p className="text-[11px] text-muted">{u.email}</p></td>
              <td className="px-3 py-3 text-xs">{ROLE_LABELS[u.role] ?? u.role}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  )
}

/* ── Pending approvals (real, Supabase-backed) ───────────────── */

export function PendingApprovalsTab() {
  const { pendingSignups, approveSignup, rejectSignup } = useAuthStore()
  const [roleChoice, setRoleChoice] = useState<Record<string, Role>>({})

  if (pendingSignups.length === 0) {
    return (
      <Card className="flex h-40 items-center justify-center">
        <p className="flex items-center gap-2 text-sm text-muted">
          <UserCheck size={16} /> No signups waiting on approval
        </p>
      </Card>
    )
  }

  return (
    <div className="space-y-3">
      {pendingSignups.map((p) => {
        const role = roleChoice[p.id] ?? 'staff'
        return (
          <Card key={p.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div>
              <p className="text-[13px] font-medium text-heading">{p.name}</p>
              <p className="font-mono text-xs text-muted">{p.email}</p>
              <p className="text-[11px] text-muted">
                Signed up {new Date(p.createdAt).toLocaleString()}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={role}
                onChange={(e) => setRoleChoice((r) => ({ ...r, [p.id]: e.target.value as Role }))}
              >
                {INTERNAL_ROLES.map((r) => (
                  <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                ))}
              </Select>
              <Button size="sm" onClick={() => approveSignup(p.id, role)}>
                <Check size={14} /> Approve
              </Button>
              <Button size="sm" variant="ghost" className="text-accent-coral" onClick={() => rejectSignup(p.id)}>
                <X size={14} /> Reject
              </Button>
            </div>
          </Card>
        )
      })}
    </div>
  )
}

/* ── Users tab ───────────────────────────────────────────────── */

function UsersTab() {
  const { users, usersLoading, fetchUsers } = useAuthStore()

  useEffect(() => {
    fetchUsers()
  }, [fetchUsers])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [inviteOpen, setInviteOpen] = useState(false)
  const selected = users.find((u) => u.id === selectedId) ?? null
  // F6: who has two-factor on, read from the real authenticators (Admin only, from the database)
  const [mfa, setMfa] = useState<Map<string, { on: boolean; left: number }>>(new Map())
  const loadMfa = () => { void supabase.rpc('mfa_overview').then(({ data }) => setMfa(new Map(((data as { user_id: string; has_2fa: boolean; backup_left: number }[] | null) ?? []).map((r) => [r.user_id, { on: r.has_2fa, left: r.backup_left }])))) }
  useEffect(loadMfa, [users.length])
  const mfaOn = (u: AppUser) => (mfa.size ? !!mfa.get(u.id)?.on : u.mfaEnabled)

  const userRows = users.map((u) => ({
    Name: u.name,
    Email: u.email,
    Role: ROLE_LABELS[u.role],
    MFA: mfaOn(u) ? 'On' : 'Off',
    Companies: (u.memberships ?? []).map((m) => `${m.tenantName} (${m.role})`).join('; '),
    Status: u.status,
  }))

  return (
    <div className="space-y-5">
      <div className="flex justify-end gap-2">
        <CsvButton filename="users" rows={userRows} />
        <Button onClick={() => setInviteOpen(true)}>
          <UserPlus size={15} /> Invite user
        </Button>
      </div>

      {usersLoading && (
        <p className="text-sm text-muted">Loading accounts…</p>
      )}
      {!usersLoading && users.length === 0 && (
        <p className="text-sm text-muted">No accounts found.</p>
      )}

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
                <th className="px-5 py-3 font-medium">Name</th>
                <th className="px-3 py-3 font-medium">Email</th>
                <th className="px-3 py-3 font-medium">Role</th>
                <th className="px-3 py-3 font-medium">MFA</th>
                <th className="px-3 py-3 font-medium">Companies</th>
                <th className="px-5 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => {
                const overridden = Object.keys(u.overrides).length
                return (
                  <tr
                    key={u.id}
                    onClick={() => setSelectedId(u.id === selectedId ? null : u.id)}
                    className={`cursor-pointer border-b border-line last:border-0 hover:bg-surface-2/60 ${
                      selectedId === u.id ? 'bg-primary/5' : ''
                    }`}
                  >
                    <td className="px-5 py-3">
                      <p className="text-[13px] font-medium text-heading"><RowOpen onOpen={() => setSelectedId(u.id === selectedId ? null : u.id)}>{u.name}</RowOpen></p>
                      {u.scopeName && <p className="text-[11px] text-muted">{u.scopeName}</p>}
                    </td>
                    <td className="px-3 py-3 font-mono text-xs text-body">{u.email}</td>
                    <td className="px-3 py-3">
                      <span className="rounded-badge bg-surface-2 px-2 py-0.5 text-[11px] font-semibold text-heading">
                        {ROLE_LABELS[u.role]}
                      </span>
                      {overridden > 0 && (
                        <span className="ml-1.5 rounded-badge bg-was px-1.5 py-0.5 text-[10px] font-semibold text-wa">
                          {overridden} override{overridden > 1 ? 's' : ''}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-xs">
                      {mfaOn(u) ? <span className="text-primary">On</span> : <span className="text-muted">Off</span>}
                    </td>
                    <td className="px-3 py-3 text-xs">
                      {(u.memberships?.length ?? 0) === 0 ? (
                        <span className="text-accent-orange">No access</span>
                      ) : (
                        <span className="text-body">
                          {u.memberships!.map((m) => m.tenantName).join(' · ')}
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3">
                      <Badge tone={STATUS_TONE[u.status]} label={u.status} />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {selected && <UserDetail user={selected} mfaOn={mfaOn(selected)} onMfaReset={loadMfa} />}
      <InviteModal open={inviteOpen} onClose={() => setInviteOpen(false)} />
    </div>
  )
}

function UserDetail({ user: u, mfaOn, onMfaReset }: { user: AppUser; mfaOn: boolean; onMfaReset: () => void }) {
  const { assignRole, setOverride, setStatus, removeUser, sendPasswordReset } = useAuthStore()
  const [resetMsg, setResetMsg] = useState('')
  const rks = useRksLook() // P0: Kinetic uses the RKS people and ticks pages
  const current = useCurrentUser()
  const isSelf = current?.id === u.id
  const external = !!u.scopeName

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-bold">{u.name}</h3>
          <p className="font-mono text-xs text-muted">{u.email}{u.scopeName ? ` · ${u.scopeName}` : ''}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {u.status !== 'Suspended' ? (
            <Button size="sm" variant="secondary" className="text-accent-coral" disabled={isSelf} onClick={() => setStatus(u.id, 'Suspended')}>
              Suspend
            </Button>
          ) : (
            <Button size="sm" onClick={() => setStatus(u.id, 'Active')}>Reactivate</Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => { if (!window.confirm(`Send a password-reset email to ${u.email}?`)) return; void sendPasswordReset(u.email).then(({ error }) => setResetMsg(error ?? `Reset email sent to ${u.email}.`)) }}><KeyRound size={14} /> Reset password</Button>
          {mfaOn && !isSelf && !external && (
            <Button size="sm" variant="ghost" onClick={() => { if (!window.confirm(`Reset two-factor for ${u.name}? Their authenticator and backup codes are removed, and they set up a new one at next sign-in.`)) return; void supabase.rpc('admin_reset_mfa', { p_user: u.id }).then(({ error }) => { setResetMsg(error ? error.message : `Two-factor reset for ${u.name}.`); if (!error) onMfaReset() }) }}><ShieldCheck size={14} /> Reset two-factor</Button>
          )}
          {resetMsg && <span className="text-xs text-muted">{resetMsg}</span>}
          <Button size="sm" variant="ghost" className="text-accent-coral" disabled={isSelf} onClick={() => removeUser(u.id)}>
            <Trash2 size={14} /> Remove
          </Button>
        </div>
      </div>

      <CompanyAccess user={u} isSelf={isSelf} />

      {isSelf && (
        <p className="mt-3 rounded-btn border border-[#FDE68A] bg-was/50 px-3 py-2 text-xs text-wa">
          This is your own account — you can't suspend or remove yourself.
        </p>
      )}

      {/* Role assignment */}
      <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Role — changes access immediately">
          <Select value={u.role} disabled={rks} title={rks ? 'In RKS roles are changed in Access & KYC' : undefined} onChange={(e) => assignRole(u.id, e.target.value as Role)}>
            {ALL_ROLES.filter((r) => r !== 'management' || u.role === 'management').filter((r) => r !== 'ops' || u.role === 'ops').map((r) => (
              <option key={r} value={r}>{ROLE_LABELS[r]}</option>
            ))}
          </Select>
        </Field>
        <div className="flex items-end pb-1 text-xs text-muted">
          {external
            ? 'External login — module access is governed inside the customer/agent record, not here.'
            : 'Sets the default access below. Override individual modules on the right.'}
        </div>
      </div>

      {/* Per-user overrides (internal only) */}
      {!external && (
        <div className="mt-5">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
            Per-user access — override the role default where needed
          </p>
          <div className="overflow-x-auto rounded-card border border-line">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-line bg-surface-2/60 text-[11px] uppercase tracking-wide text-muted">
                  <th className="px-4 py-2.5 font-medium">Module</th>
                  <th className="px-3 py-2.5 font-medium">Role default</th>
                  <th className="px-3 py-2.5 font-medium">This user</th>
                </tr>
              </thead>
              <tbody>
                {MODULES.filter((m) => m.key !== 'users' || u.role === 'admin').map((m) => {
                  const def = ROLE_MATRIX[u.role][m.key]
                  const eff = effectiveAccess(u.role, u.overrides, m.key)
                  const isOverride = m.key in u.overrides
                  return (
                    <tr key={m.key} className="border-b border-line bg-surface last:border-0">
                      <td className="px-4 py-2 text-[13px] font-medium text-heading">{m.label}</td>
                      <td className="px-3 py-2 text-xs text-muted">{ACCESS_LABEL[def]}</td>
                      <td className="px-3 py-2">
                        <select
                          value={isOverride ? eff : 'inherit'}
                          onChange={(e) => setOverride(u.id, m.key, e.target.value as Access | 'inherit')}
                          className={`rounded-btn border px-2 py-1 text-xs ${
                            isOverride
                              ? 'border-[#F59E0B] bg-was/60 font-semibold text-wa'
                              : 'border-line bg-surface text-body'
                          }`}
                        >
                          <option value="inherit">Inherit ({ACCESS_LABEL[def]})</option>
                          <option value="full">Grant · Full</option>
                          <option value="view">Grant · View</option>
                          <option value="none">Revoke</option>
                        </select>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[11px] text-muted">
            Highlighted rows differ from the role default. This is the "by your convenience" layer — grant one
            person extra access without inventing a new role.
          </p>
        </div>
      )}
    </Card>
  )
}

function InviteModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const inviteUser = useAuthStore((s) => s.inviteUser)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>('staff')
  const valid = name && email.includes('@')

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Invite a user"
      subtitle="They receive an email invite and set their own password"
      footer={
        <Button
          disabled={!valid}
          className="disabled:opacity-50"
          onClick={() => {
            inviteUser({ name, email, role })
            setName(''); setEmail(''); setRole('staff')
            onClose()
          }}
        >
          Send invite
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Full name">
          <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Anjali Verma" />
        </Field>
        <Field label="Work email">
          <TextInput value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@kintlog.com" />
        </Field>
        <Field label="Role">
          <Select value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {INTERNAL_ROLES.map((r) => (
              <option key={r} value={r}>{ROLE_LABELS[r]}</option>
            ))}
          </Select>
        </Field>
      </div>
      <p className="mt-3 text-xs text-muted">
        The role sets their default access; you can fine-tune per-module overrides after they appear in the list.
      </p>
    </Modal>
  )
}

/* ── Roles & permissions matrix tab ──────────────────────────── */

function RolesTab() {
  const roles = INTERNAL_ROLES
  const cell = (a: Access) =>
    a === 'full'
      ? { t: 'Full', c: '#047857', bg: '#ECFDF5' }
      : a === 'view'
        ? { t: 'View', c: '#1D4ED8', bg: '#EFF6FF' }
        : { t: '—', c: '#94A3B8', bg: 'transparent' }

  return (
    <Card className="overflow-hidden">
      <div className="flex items-center gap-2 px-5 pt-5">
        <Eye size={15} className="text-muted" />
        <p className="text-xs text-muted">
          Live map of who can do what. This same matrix becomes the server-side security policy when the
          database is connected — the UI hides, RLS enforces.
        </p>
      </div>
      <div className="overflow-x-auto p-5">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="text-[11px] uppercase tracking-wide text-muted">
              <th className="sticky left-0 bg-surface px-3 py-2 font-medium">Module</th>
              {roles.map((r) => (
                <th key={r} className="px-3 py-2 text-center font-medium">{ROLE_LABELS[r]}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {MODULES.map((m) => (
              <tr key={m.key} className="border-t border-line">
                <td className="sticky left-0 bg-surface px-3 py-2 text-[13px] font-medium text-heading">{m.label}</td>
                {roles.map((r) => {
                  const s = cell(ROLE_MATRIX[r][m.key])
                  return (
                    <td key={r} className="px-3 py-2 text-center">
                      <span
                        className="inline-block min-w-[44px] rounded-badge px-2 py-0.5 text-[11px] font-semibold"
                        style={{ color: s.c, backgroundColor: s.bg }}
                      >
                        {s.t}
                      </span>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="px-5 pb-5 text-[11px] text-muted">
        Customer &amp; Agent roles aren't shown — they never enter the internal shell; they get a scoped portal
        of only their own shipments.
      </p>
    </Card>
  )
}

/**
 * Which companies this person may open, and as what.
 *
 * Siddharth: "Yes admin can also choose who can login to which company."
 * Access is a membership row, which is also what row-level security reads —
 * so revoking here genuinely stops the data reaching them, rather than just
 * hiding a menu.
 */
function CompanyAccess({ user: u, isSelf }: { user: AppUser; isSelf: boolean }) {
  const companies = useAuthStore((s) => s.companies)
  const setMembership = useAuthStore((s) => s.setMembership)
  const setApprover = useAuthStore((s) => s.setApprover)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const roleIn = (tenantId: string) =>
    u.memberships?.find((m) => m.tenantId === tenantId)?.role ?? null

  const change = async (tenantId: string, role: Role | null) => {
    setBusy(tenantId)
    setError(null)
    const refused = await setMembership(u.id, tenantId, role)
    if (refused) setError(refused)
    setBusy(null)
  }

  if (companies.length === 0) return null

  return (
    <div className="mt-5 border-t border-line pt-4">
      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Company access</p>
      <p className="mb-3 text-xs text-muted">
        A person can hold a different role in each company. Removing access here stops their
        data reaching them, not just the menu item.
      </p>
      {error && <p className="mb-2 text-xs text-red-600">{error}</p>}
      <div className="space-y-2">
        {companies.map((c) => {
          const role = roleIn(c.id)
          // Taking your own last company away would lock you out of the app
          // with no way back in, so that one choice is blocked.
          const lastOwn = isSelf && (u.memberships?.length ?? 0) <= 1 && role !== null
          return (
            <div
              key={c.id}
              className="flex flex-wrap items-center gap-3 rounded-btn border border-line bg-surface-2/40 px-3 py-2"
            >
              <span className="text-[13px] font-medium text-heading">{c.name}</span>
              <div className="ml-auto flex items-center gap-2">
                <select
                  value={role ?? ''}
                  disabled={busy === c.id || lastOwn}
                  onChange={(e) => change(c.id, (e.target.value || null) as Role | null)}
                  className="rounded-btn border border-line bg-surface px-2.5 py-1 text-xs font-medium text-heading focus:border-primary focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <option value="">No access</option>
                  {INTERNAL_ROLES.map((r) => (
                    <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                  ))}
                </select>
                {busy === c.id && <span className="text-[11px] text-muted">Saving…</span>}
              </div>
              {/* The Approver role (spec v2): works the approval queue without
                  being an Admin. An Admin already can, so the toggle is only
                  offered for everyone else. It cannot decide its own request,
                  change Users & Roles or settings, or give the role away --
                  the database refuses all three. */}
              {role && role !== 'admin' && (
                <label className="flex w-full cursor-pointer items-center gap-2 text-[11px] text-muted">
                  <input
                    type="checkbox"
                    className="accent-primary"
                    checked={!!u.memberships?.find((m) => m.tenantId === c.id)?.isApprover}
                    disabled={busy === c.id}
                    onChange={async (e) => {
                      setBusy(c.id)
                      await setApprover(u.id, c.id, e.target.checked)
                      setBusy(null)
                    }}
                  />
                  Approver in {c.name} — can work the approval queue, but not their own requests
                </label>
              )}
              {lastOwn && (
                <p className="w-full text-[11px] text-accent-orange">
                  This is your only company — removing it would lock you out.
                </p>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
