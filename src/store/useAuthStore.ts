/* ── Auth + user directory store ─────────────────────────────────
   Real session/identity (Phase 1 — Supabase Auth): `session`/`profile`
   below are the actual signed-in user, persisted by Supabase across
   navigation and reloads. The `users` directory + admin actions
   (assignRole, inviteUser, etc.) still run on the in-memory mock list —
   the Users & Roles admin page hasn't been migrated to Supabase yet
   (that's a later phase). External customer/agent logins are governed
   inside their own records, not here (design §4).                  */

import { endView } from '../lib/portalView'
import { setPreviewGuard } from '../lib/previewGuard'
import { holdDataCalls, setCompanyRealigner } from '../lib/errorTracking'
import { forgetThisDevice } from '../lib/device'
import { SIGNED_OUT, keepPage, signedOutByItself, signingOut } from '../lib/signedOut'
import { logoutScope } from '../lib/signInLimit'
import { hostCompanyKind } from '../lib/hostCompany'
import { forgetOpenCompany } from '../lib/loadingBrand'
import { notRecognisedMessage, portalLoginAllowed, resetRedirectFor, setStaffCompany, setTabCompany, signInErrorFor, tabCompanyKind, type LoginCheck } from '../lib/portalHost'
import { addressMovesOn, companyAddressKind, homeAddressFor, keptPath, movePath, switchAddressFor, companyAddressUrl } from '../lib/companyAddress'
import { companyKindOf, type CompanyKind } from '../lib/companyKind'
import { startHandoff, withHandoffParam } from '../lib/companyHandoff'
import { cookieStorage } from '../lib/sharedSession'
import { disablePush } from '../lib/push'
import { startGateReads } from '../lib/gateReads'
import { create } from 'zustand'
import type { Session } from '@supabase/supabase-js'
import { AUTH_STORAGE_KEY, SHARED_SESSION, supabase } from '../lib/supabaseClient'
import { captchaToken } from '../lib/captcha'
import type { Role } from '../lib/types'
import type { Access, ModuleKey, Override } from '../lib/rbac'

export type UserStatus = 'Active' | 'Pending' | 'Invited' | 'Suspended' | 'Pending KYC' | 'Rejected'

export interface AppUser {
  id: string
  name: string
  email: string
  role: Role
  status: UserStatus
  mfaEnabled: boolean
  lastLogin: string | null
  overrides: Override
  employeeId?: string // ties to HR record for internal staff
  scopeName?: string // for external users — the customer/agent they belong to
  /** Which companies this person may open, and their role in each. */
  memberships?: { tenantId: string; tenantName: string; role: Role; isApprover?: boolean }[]
}

export interface AuditEntry {
  id: string
  at: string
  actor: string
  action: string
}

let seq = 0
const uid = () => `au${++seq}`
const now = () => new Date().toISOString()

/* The Users screen used to list ten invented accounts with last-logins in
   July 2026, and omitted whoever was actually signed in (spec F12). The real
   roster now comes from `profiles` via fetchUsers(), so the seed list is
   gone rather than kept as a fallback -- a fallback here would just be the
   same fiction, shown when a query failed. */

interface ProfileRow {
  id: string
  name: string
  email: string
  role: Role | null // null while Pending — no access until an Admin assigns one
  status: UserStatus
  mfa_enabled: boolean
  created_at: string
}

/** A real signed-in AppUser only exists once an Admin has approved the
    account and assigned a role — otherwise the caller should be shown the
    pending/suspended screen instead (see `profileStatus` in the store). */
function rowToAppUser(row: ProfileRow): AppUser | null {
  if (row.status !== 'Active' || !row.role) return null
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    status: row.status,
    mfaEnabled: row.mfa_enabled,
    lastLogin: null,
    overrides: {},
  }
}

/** Make the saved active company match what this browser is showing. Returns true when it had to change it. */
async function realignTenant(uid: string, companyId: string): Promise<boolean> {
  const { data } = await supabase.from('profiles').select('active_tenant_id').eq('id', uid).maybeSingle()
  if ((data as { active_tenant_id: string | null } | null)?.active_tenant_id === companyId) return false
  await supabase.from('profiles').update({ active_tenant_id: companyId }).eq('id', uid)
  return true
}

/** Put the saved active company back to this browser's choice just before a call that works on "the active company"
    (the saved value is one per login, so another tab or device may have moved it). No reload. */
let lastAssert = 0
export async function assertActiveCompany(opts?: { throttleMs?: number }): Promise<void> {
  const { session, activeCompanyId } = useAuthStore.getState()
  if (!session || !activeCompanyId) return
  if (opts?.throttleMs && Date.now() - lastAssert < opts.throttleMs) return
  lastAssert = Date.now()
  await realignTenant(session.user.id, activeCompanyId)
}

// When a call is refused because another tab or device moved the saved company, the tracked fetch asks this to put
// the saved company back to this browser's choice (true when it had to) and then tries the call once more.
setCompanyRealigner(async () => {
  const { session, activeCompanyId } = useAuthStore.getState()
  // S2: on a company address every call carries x-sd-company, so the saved company cannot have moved this tab's reads.
  if (tabCompanyKind()) return false
  if (!session || !activeCompanyId) return false
  return realignTenant(session.user.id, activeCompanyId)
})

/** Called when the tab comes back to the front: another tab may have switched company in the meantime. The saved value
    is put back to this tab's company, and every data call waits for that first (holdDataCalls), so the next read is
    this company's. Nothing on screen was read while the tab was hidden (polls skip hidden tabs), so the page is kept as
    it was: no reload (Siddharth 18 Dec: switching tabs must not reload the page). */
export function guardCompanyWall(): Promise<void> {
  const { session, activeCompanyId } = useAuthStore.getState()
  // S2: a company address speaks for its company on every call (x-sd-company): nothing to put back, nothing to hold.
  if (tabCompanyKind()) return Promise.resolve()
  if (!session || !activeCompanyId) return Promise.resolve()
  const p = realignTenant(session.user.id, activeCompanyId).then(() => undefined, () => undefined)
  holdDataCalls(p)
  return p
}

export interface PendingSignup {
  id: string
  name: string
  email: string
  createdAt: string
}

/** A company the signed-in person belongs to, and their role there. A person
    can hold a different role in each — an Admin at Kinetic may be Finance at
    RKS — so the role travels with the membership, not the profile. */
export interface Company {
  id: string
  name: string
  role: Role
  /** Spec v2: may work the approvals queue in this company, without being an
      Admin. Per company, because a person can hold different standing in
      each. Only an Admin can grant it. */
  isApprover?: boolean
  /** K5b: this company runs the RKS Freight FWD rules and screens (tenants.ff_rks_rules). On for RKS; off for Kinetic until K5c. */
  ffRules?: boolean
  /** KP1: this company answers access checks by ticks (tenants.ticks_on) before its booking rules switch. Always true where ffRules is. */
  ticksOn?: boolean
  /** SQL 2650: this person uses the simple view here (RKS Admins only, see lib/simpleView.ts). */
  simpleView?: boolean
  /** SQL 4058: "MD view" is in this person's name menu at this company */
  mdSwitch?: boolean
  /** SQL 3704: the extra parts of this person's MD view (lib/simpleView.ts, useMdParts). */
  mdParts?: string[]
  /** Which of the three companies this is: the mark on its row (SQL 3620), else from its name. */
  kind?: CompanyKind
}

interface AuthState {
  users: AppUser[]
  /** Every company this person may open. Empty until the profile loads. */
  companies: Company[]
  /** The company whose data the whole session is scoped to. Null means the
      chooser has not been answered yet. */
  activeCompanyId: string | null
  /** S3 (4): this is a company address (kinetic.shippingdesk.in) for a company the person does not belong to. */
  wrongAddress: CompanyKind | null
  /** Subdomains v2: a one-company person who signed in on www; the app shows "Continue at <their address>" instead of moving them silently. */
  continueAt: CompanyKind | null
  /** False until the signed-in person's profile has been read once: until then "awaiting approval" must not be shown. */
  profileLoaded: boolean
  companiesLoading: boolean
  /** 18 Dec (shared): set when the company list could not be read (network or server error), as opposed to a list that loaded empty. */
  companiesError: string | null
  loadCompanies: () => Promise<void>
  /** The real signed-up accounts, read from `profiles` with each person's
      company memberships. Replaces the ten invented rows the Users screen
      used to show (spec F12). */
  fetchUsers: () => Promise<void>
  usersLoading: boolean
  /** Grants or revokes a person's access to a company, with their role there.
      Siddharth: "admin can also choose who can login to which company." */
  /** Resolves to the database's refusal, or null on success -- so the screen
      can say why, for example that this is the company's last Admin. */
  setMembership: (userId: string, tenantId: string, role: Role | null) => Promise<string | null>
  /** Admin-only: give or remove the Approver role for one person in one company. */
  setApprover: (userId: string, tenantId: string, isApprover: boolean) => Promise<void>
  /** Switches company for the session. Row-level security reads the same
      value from the database, so this is the real scope change, not a filter. */
  /** `covered`: the page leaves only once this is done (the liquid covers it, lib/flow.ts) */
  setActiveCompany: (companyId: string, covered?: Promise<unknown>) => Promise<void>
  viewAsRole: Role | null // admin-only "preview as" — never escalates
  /** R1d: an Admin previewing one named person (their role, their ticks, their sensitive items). Screen preview only: it never widens what the server returns. */
  previewAs: { userId: string; name: string; role: Role } | null
  setPreviewAs: (p: { userId: string; name: string; role: Role } | null) => void
  audit: AuditEntry[]

  // Real session (Supabase Auth) — persisted across navigation/reload
  session: Session | null
  profile: AppUser | null
  /** Raw status of the signed-in row even when `profile` is null (Pending/Suspended) —
      lets the UI show "waiting for approval" instead of bouncing back to sign-in. */
  profileStatus: UserStatus | null
  authLoading: boolean
  authError: string | null
  /** True after the user clicks a password-reset email link (Supabase fires a
      PASSWORD_RECOVERY event). While true the app shows the "set new password"
      screen instead of the normal shell, even though a session now exists. */
  recoveryMode: boolean

  initAuth: () => void
  /** A username or an email. */
  signIn: (identifier: string, password: string) => Promise<{ error: string | null }>
  signUp: (email: string, password: string, name: string) => Promise<{ error: string | null }>
  signOut: () => Promise<void>
  /** Logout and forget this device: also deletes this device's record on the server. */
  signOutForgetDevice: () => Promise<void>
  signOutEverywhere: () => Promise<void>
  setViewAs: (role: Role | null) => void

  // Password reset / change (Supabase Auth)
  sendPasswordReset: (email: string) => Promise<{ error: string | null }>
  updatePassword: (newPassword: string) => Promise<{ error: string | null }>
  clearRecoveryMode: () => void

  // Real Admin approval queue (Supabase-backed) — every other admin action
  // below this still runs on the in-memory mock directory, see note above.
  pendingSignups: PendingSignup[]
  fetchPendingSignups: () => Promise<void>
  approveSignup: (userId: string, role: Role) => Promise<void>
  rejectSignup: (userId: string) => Promise<void>

  /** Total rows in `profiles` — the 10-account cap (0003_account_limit.sql)
      counts against this. Admin-only: RLS only lets admins select every row. */
  accountCount: number | null
  fetchAccountCount: () => Promise<void>

  // Admin actions — still on the in-memory mock directory (Users & Roles
  // page migration is a later phase); real signed-in users aren't in `users`.
  assignRole: (userId: string, role: Role) => void
  setOverride: (userId: string, key: ModuleKey, access: Access | 'inherit') => void
  setStatus: (userId: string, status: UserStatus) => void
  inviteUser: (input: { name: string; email: string; role: Role }) => void
  removeUser: (userId: string) => void
}

function logAudit(list: AuditEntry[], actor: string, action: string): AuditEntry[] {
  return [{ id: uid(), at: now(), actor, action }, ...list]
}

/** Start-up asks for the profile and the companies twice at the same moment (the saved session, then Supabase's own event); the second asker gets the
    first one's answer while it is still on its way. A later read is always a new one. */
const underWay = new Map<string, Promise<unknown>>()
function shareWhileLoading<T>(key: string, run: () => Promise<T>): Promise<T> {
  const hit = underWay.get(key) as Promise<T> | undefined
  if (hit) return hit
  const p = run().finally(() => underWay.delete(key))
  underWay.set(key, p)
  return p
}
const fetchProfileRow = (userId: string) => shareWhileLoading(`profile:${userId}`, () => readProfileRow(userId))

async function readProfileRow(userId: string): Promise<ProfileRow | null> {
  // Stability check 20 Dec: a dropped connection here used to show "Awaiting Admin approval" to an approved user.
  // A network or server error is tried twice more; only "no profile row" (PGRST116) or a third failure gives null.
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, error } = await supabase.from('profiles').select('*').eq('id', userId).single()
    if (!error && data) return data as ProfileRow
    if (error?.code === 'PGRST116' || (!error && !data)) return null
    if (attempt < 2) await new Promise((r) => setTimeout(r, 500 * (attempt + 1) ** 2))
  }
  return null
}

interface LockState { locked?: boolean; retry_after_seconds?: number }

function lockMessage(s: LockState | null): string | null {
  if (!s?.locked) return null
  const mins = Math.max(1, Math.ceil((s.retry_after_seconds ?? 0) / 60))
  return `Too many failed attempts. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`
}

/** Null when the email may try; otherwise the message to show. */
async function checkLockout(email: string): Promise<string | null> {
  const { data } = await supabase.rpc('login_lock_status', { p_email: email })
  return lockMessage(data as LockState | null)
}

/**
 * Portal pack, section 2: on a company subdomain a customer or agent login must belong to THAT company.
 * Sets the company header first (so even the first data call is fenced by SQL 1200), then asks the server.
 * Returns false when the login does not belong here; the caller signs out and the login page shows the plain message.
 * Staff are untouched: no header, no check (the two-device fix will add the header for staff).
 */
async function portalGate(row: ProfileRow | null): Promise<boolean> {
  // Only the real company addresses (kinetic.shippingdesk.in and so on) fence a portal login. kinetic-web-app.vercel.app
  // also starts with "kinetic-", and a customer of either company who signs in there must keep working as before.
  const onCompanySite = typeof window !== 'undefined' && window.location.hostname.toLowerCase().endsWith('.shippingdesk.in')
  const hostKind = onCompanySite ? hostCompanyKind() : null
  // S2 (plan 18 Dec): staff and Admins on a company address send that company too, so this tab never reads another
  // company's rows whatever another tab or device has picked. No sign-in check for them: "No access" covers it (S3).
  if (row && hostKind && row.role !== 'customer' && row.role !== 'agent') { setTabCompany(hostKind); return true }
  if (!row || !hostKind || (row.role !== 'customer' && row.role !== 'agent')) { setTabCompany(null); return true }
  setTabCompany(hostKind)
  const { data, error } = await supabase.rpc('portal_login_check', { p_company: hostKind })
  // Before 1200 is applied the function is missing: keep today's behaviour. Any other failure: the database still
  // fences every read by the header, so nothing from another company can show.
  const check: LoginCheck | 'unavailable' = error ? 'unavailable' : ((data as LoginCheck) ?? null)
  return portalLoginAllowed(hostKind, check)
}

/** Records one wrong password; returns the lock message if that tripped the lock. */
async function reportFailure(email: string, authMessage: string): Promise<string | null> {
  // Only a wrong password counts; a network or server error is not an attempt.
  if (!/invalid login credentials/i.test(authMessage)) return null
  const { data } = await supabase.rpc('record_login_failure', { p_email: email })
  return lockMessage(data as LockState | null)
}

const PICKED_KEY = 'kinetic.pickedCompany'
const LAST_KEY = 'kinetic.lastCompany'

function pickedThisSession(): string | null {
  try {
    return sessionStorage.getItem(PICKED_KEY)
  } catch {
    return null
  }
}

/** The company used last time on this browser, for the chooser to highlight. */
export function lastCompanyId(): string | null {
  try {
    return localStorage.getItem(LAST_KEY)
  } catch {
    return null
  }
}

/** The sign-in time already reported to record_login in this page load. */
let lastLoginReported: string | null = null

/**
 * Tells the server this person signed in, once per sign-in. The server reads
 * the address and browser from the request; the unique key on (user, time)
 * makes a repeat harmless. Called from both the page-load path and the
 * auth-change path, because a reload restores the session without a change.
 */
function reportLogin(session: Session) {
  const signedInAt = session.user.last_sign_in_at
  if (!signedInAt || signedInAt === lastLoginReported) return
  lastLoginReported = signedInAt
  // The builder only sends the request once it is awaited or chained.
  void supabase.rpc('record_login', { p_signed_in_at: signedInAt }).then(() => undefined)
}

/** Two logouts (spec A1): plain Logout keeps the remembered device; Logout and forget this device deletes its record. Both are logged. */
async function endSession(forget: boolean) {
  setPreviewGuard(false) // signing out ends a preview too, so the sign-out itself is not refused (kr/072)
  signingOut()
  try { sessionStorage.removeItem('kinetic.pickedCompany') } catch { /* nothing to clear */ }
  endView() // a tab left on "View as customer" does not open there for the next sign-in
  forgetOpenCompany() // shippingdesk.in: the next sign-in shows the plain loader until a company is picked
  // Free any invoice draft this person was editing, while the session is still live (else others wait 3 minutes).
  await Promise.resolve(supabase.rpc('release_my_invoice_edits')).catch(() => undefined)
  if (forget) { await disablePush(); await forgetThisDevice() }
  else await Promise.resolve(supabase.rpc('log_security_event', { p_event: 'logout' })).catch(() => undefined)
  await supabase.auth.signOut({ scope: logoutScope() })
}

// Reset links must land on one canonical, allow-listed origin. www.shippingdesk.in and
// shippingdesk.in are different origins to Supabase; if the one in use is not in the
// Redirect URLs list, Supabase silently falls back to the Site URL (an old vercel link).
function resetRedirectUrl(): string {
  const host = window.location.hostname
  // Portal pack 2.4: once the subdomains are in Supabase's list (VITE_SUBDOMAIN_REDIRECTS), a reset asked on
  // rks.shippingdesk.in comes back to rks.shippingdesk.in. Until then, the canonical address as before.
  return resetRedirectFor(window.location.origin, host)
}

export const useAuthStore = create<AuthState>((set, get) => ({
  users: [],
  viewAsRole: null,
  previewAs: null,
  audit: [
    { id: 'a0', at: '2026-07-01T09:00:00Z', actor: 'System', action: 'RBAC initialised — 8 roles, 10 staff/external logins seeded' },
  ],

  session: null,
  profile: null,
  profileStatus: null,
  authLoading: true,
  authError: null,
  recoveryMode: false,
  pendingSignups: [],
  accountCount: null,
  companies: [],
  activeCompanyId: null,
  wrongAddress: null,
  continueAt: null,
  profileLoaded: false,
  companiesLoading: true,
  companiesError: null,
  usersLoading: true,

  initAuth: () => {
    // S2: on a company address the header goes on from the very first call (the profile read included); it is the
    // same company a portal login there is fenced to, and portalGate settles it once the person is known.
    setTabCompany(companyAddressKind())
    const applyRow = async (row: ProfileRow | null) => {
      if (!(await portalGate(row))) {
        // Not a login of this company: same words as a wrong password, then back to the login page.
        const kind = hostCompanyKind()
        set({ authError: kind ? notRecognisedMessage(kind) : null })
        await endSession(false)
        setTabCompany(null)
        return
      }
      // Keep the same profile object when nothing changed, so screens that depend on it do not reload their data.
      const next = row ? rowToAppUser(row) : null
      const cur = get().profile
      const same = !!cur && !!next && JSON.stringify(cur) === JSON.stringify(next)
      set({ profile: same ? cur : next, profileStatus: row?.status ?? null, profileLoaded: true })
    }

    supabase.auth.getSession().then(async ({ data: { session } }) => {
      const row = session ? await fetchProfileRow(session.user.id) : null
      await applyRow(row)
      set({ session, authLoading: false })
      if (session) {
        reportLogin(session)
        void get().loadCompanies()
      }
      else set({ companies: [], activeCompanyId: null, companiesLoading: false })
    })

    supabase.auth.onAuthStateChange((event, session) => {
      // Arriving via a reset-email link: show the set-new-password screen
      // rather than dropping the user straight into the app.
      if (event === 'PASSWORD_RECOVERY') set({ recoveryMode: true })
      // Siddharth 18 Dec ("if i leave the page and go on another tab for 10 seconds, and come back it reloads"): Supabase
      // announces SIGNED_IN again every time the tab is shown, and TOKEN_REFRESHED about once an hour. For the person
      // already on screen that is not a new sign-in, so nothing on screen is replaced: the session object changes only
      // when the token did, and the profile and company list are re-read quietly (they keep their objects when unchanged).
      const st = get()
      if (event !== 'PASSWORD_RECOVERY' && session && st.session?.user.id === session.user.id
          && st.profileLoaded && st.profile?.id === session.user.id) {
        if (st.session.access_token !== session.access_token || st.authLoading) set({ session, authLoading: false })
        if (event === 'SIGNED_IN' || event === 'USER_UPDATED') {
          void fetchProfileRow(session.user.id).then(applyRow)
          void get().loadCompanies()
        }
        return
      }
      const byItself = !session && signedOutByItself() && !!st.session
      if (byItself) { keepPage(st.session!.user.id, st.activeCompanyId); set({ authError: st.authError ?? SIGNED_OUT }) }
      set({ session, authLoading: false })
      if (session) {
        // A different person just signed in: hold the neutral loader until their profile AND companies are read, so
        // "Awaiting Admin approval" / "No company access" never flash while they load (BUG-050).
        if (get().profile?.id !== session.user.id) set({ profile: null, profileStatus: null, profileLoaded: false, companiesLoading: true })
        reportLogin(session)
        void fetchProfileRow(session.user.id).then(applyRow)
        void get().loadCompanies()
      } else {
        forgetOpenCompany() // signed out (or the session ended): no company is open in this tab any more
        set({
          profile: null, profileStatus: null, profileLoaded: false, viewAsRole: null, previewAs: null,
          companies: [], activeCompanyId: null, wrongAddress: null, continueAt: null, companiesLoading: false,
        })
      }
    })
  },

  fetchUsers: async () => {
    const [profiles, memberships, tenants] = await Promise.all([
      supabase.from('profiles').select('*').order('created_at', { ascending: true }),
      supabase.from('memberships').select('user_id, tenant_id, role, is_approver'),
      supabase.from('tenants').select('id, name'),
    ])
    if (profiles.error || !profiles.data) {
      set({ usersLoading: false })
      return
    }
    const tenantName = new Map(
      ((tenants.data as { id: string; name: string }[]) ?? []).map((t) => [t.id, t.name]),
    )
    const byUser = new Map<string, { tenantId: string; tenantName: string; role: Role; isApprover?: boolean }[]>()
    for (const m of ((memberships.data as { user_id: string; tenant_id: string; role: Role; is_approver: boolean }[]) ?? [])) {
      const list = byUser.get(m.user_id) ?? []
      list.push({ tenantId: m.tenant_id, tenantName: tenantName.get(m.tenant_id) ?? '—', role: m.role, isApprover: m.is_approver })
      byUser.set(m.user_id, list)
    }
    const rows = (profiles.data as ProfileRow[]).map((r) => ({
      id: r.id,
      name: r.name,
      email: r.email,
      // A Pending account has no role yet; show it rather than hiding the row.
      role: (r.role ?? 'ops') as Role,
      status: r.status,
      mfaEnabled: r.mfa_enabled,
      lastLogin: null,
      overrides: {} as Override,
      memberships: (byUser.get(r.id) ?? []).sort((a, b) => a.tenantName.localeCompare(b.tenantName)),
    }))
    set({ users: rows, usersLoading: false })
  },

  setMembership: async (userId, tenantId, role) => {
    // R1c: one server call that checks the caller is an Admin of THAT company, writes the role, and on removal also clears the person's
    // tab and sensitive-item ticks. Falls back to the old direct write until the function exists.
    const rpc = await supabase.rpc('set_company_access', { p_user: userId, p_tenant: tenantId, p_role: role })
    if (!rpc.error) { await get().fetchUsers(); return null }
    if (!/could not find the function|schema cache/i.test(rpc.error.message)) return rpc.error.message
    if (role === null) {
      const { error } = await supabase
        .from('memberships')
        .delete()
        .eq('user_id', userId)
        .eq('tenant_id', tenantId)
      if (error) return error.message
    } else {
      const { error } = await supabase
        .from('memberships')
        .upsert({ user_id: userId, tenant_id: tenantId, role }, { onConflict: 'user_id,tenant_id' })
      if (error) return error.message
    }
    await get().fetchUsers()
    return null
  },

  setApprover: async (userId, tenantId, isApprover) => {
    // Refused by RLS and by a trigger for anyone but an Admin; this is only
    // the call.
    const { error } = await supabase
      .from('memberships')
      .update({ is_approver: isApprover })
      .eq('user_id', userId)
      .eq('tenant_id', tenantId)
    if (error) {
      set({ authError: error.message })
      return
    }
    await get().fetchUsers()
  },

  loadCompanies: () => shareWhileLoading(`companies:${get().session?.user.id ?? ''}`, async () => {
    // 18 Dec (shared): a list that failed to load says so with a Retry (App.tsx), never "No company access"
    // a quiet re-read (tab shown again) that fails keeps the list already loaded
    const failed = (msg: string) => get().companies.length
      ? set({ companiesLoading: false })
      : set({ companies: [], activeCompanyId: null, companiesLoading: false, companiesError: msg || 'Could not load your companies.' })
    try {
      // sweep 39: a saved session that has ended (expired, or signed out elsewhere) goes back to sign-in instead of
      // showing "No company access". Only a clear auth answer counts; a network hiccup keeps the person signed in.
      const sessionEnded = async () => {
        forgetOpenCompany()
        await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined)
        set({ session: null, profile: null, profileStatus: null, profileLoaded: false, companies: [], activeCompanyId: null, companiesLoading: false })
      }
      const isEnded = (e: { status?: number; message?: string; code?: string } | null | undefined) =>
        !!e && (e.status === 401 || e.status === 403 || e.code === 'PGRST301' || /jwt|session (missing|not found|expired)|auth session missing/i.test(e.message ?? ''))
      // Speed (23 Dec): the check that the session is still good and the three lists it guards are asked together. The lists are only used once the
      // check has answered, and only when it names the same person; otherwise they are asked again for that person.
      const readLists = (id: string) => Promise.all([
        supabase.from('memberships').select('tenant_id, role, is_approver, tenants(id, name, ff_rks_rules)').eq('user_id', id),
        // KP1: the ticks switch is read on its own so a company list still loads before migration 0304 is applied (an error just means "off").
        // SQL 2650: the simple view switch is read the same way (before 2650 the read fails and everyone keeps the usual screens).
        supabase.from('tenants').select('*'), // every column, so the company mark (SQL 3620) comes along once it is there
        supabase.from('memberships').select('*').eq('user_id', id), // every column, so the read works before SQL 3704 adds md_parts too
      ])
      const guess = get().session?.user.id
      if (guess && !get().companies.length) startGateReads(guess, !!tabCompanyKind()) // opening the app, not a tab shown again
      const early = guess ? readLists(guess) : null
      early?.catch(() => undefined)
      const { data: auth, error: authErr } = await supabase.auth.getUser()
      const uid = auth.user?.id
      if (!uid) {
        if (get().session && isEnded(authErr)) { await sessionEnded(); return }
        if (get().session && authErr) { failed(authErr.message); return }
        set({ companies: [], activeCompanyId: null, companiesLoading: false, companiesError: null })
        return
      }
      const [memberships, tk, sv] = await (early && guess === uid ? early : readLists(uid))
      if (isEnded(memberships.error)) { await sessionEnded(); return }
      if (memberships.error) { failed(memberships.error.message); return }
      const rows = (memberships.data ?? []) as unknown as {
        tenant_id: string
        role: Role
        is_approver: boolean
        tenants: { id: string; name: string; ff_rks_rules?: boolean } | null
      }[]
      const companies: Company[] = rows
        .filter((r) => r.tenants)
        .map((r) => ({ id: r.tenant_id, name: r.tenants!.name, role: r.role, isApprover: r.is_approver, ffRules: !!r.tenants!.ff_rks_rules, kind: companyKindOf(r.tenants!.name) }))
        .sort((a, b) => a.name.localeCompare(b.name))
      if (!tk.error) {
        const on = new Set(((tk.data as { id: string; ticks_on: boolean }[]) ?? []).filter((t) => t.ticks_on).map((t) => t.id))
        companies.forEach((c) => { c.ticksOn = on.has(c.id) || !!c.ffRules })
        const kinds = new Map(((tk.data as { id: string; company_kind?: CompanyKind | null }[]) ?? []).map((x) => [x.id, x.company_kind]))
        companies.forEach((c) => { c.kind = kinds.get(c.id) ?? c.kind })
      }
      if (!sv.error) {
        const on = new Set(((sv.data as { tenant_id: string; simple_view: boolean }[]) ?? []).filter((m) => m.simple_view).map((m) => m.tenant_id))
        companies.forEach((c) => { if (on.has(c.id)) c.simpleView = true })
        for (const m of (sv.data as { tenant_id: string; md_switch?: boolean }[]) ?? []) { const c = m.md_switch && companies.find((x) => x.id === m.tenant_id); if (c) c.mdSwitch = true } // SQL 4058
        for (const m of (sv.data as { tenant_id: string; md_parts?: string[] | null }[]) ?? []) { const c = companies.find((x) => x.id === m.tenant_id); if (c && m.md_parts?.length) c.mdParts = m.md_parts }
      }

      const hostKind = hostCompanyKind()
      const addrKind = companyAddressKind()
      // S3 (1): on www, a person with exactly one company is moved to that company's address, same path. The loader
      // stays up while the browser moves (companiesLoading is left true).
      const home = homeAddressFor(window.location.hostname, companies.map((c) => c.kind!), addressMovesOn())
      if (home) {
        // Subdomains v2 (22 Dec): one-company staff sign in at their own address. Signing in on www is not refused; it ends on a
        // "Continue at rks.shippingdesk.in" step (App.tsx) and the shared session goes with them, so there is no second sign-in.
        set({ companies, activeCompanyId: null, wrongAddress: null, continueAt: home, companiesLoading: false, companiesError: null })
        return
      }
      // S3 (4): a company address opens only its own company. Someone who does not belong to it gets "No access" with a
      // link to their own address (App.tsx), never another company's data under this address.
      const addrCompany = addrKind ? companies.find((c) => c.kind === addrKind) ?? null : null
      const wrongAddress = addrKind && !addrCompany && companies.length > 0 ? addrKind : null
      // Only one company means there is nothing to choose: go straight in.
      const active =
        addrKind
          ? addrCompany?.id ?? null
          : companies.length === 1
          ? companies[0].id
          : // Two companies: the choice is made each sign-in (REQ-009). This browser session
            // remembers it across the reload the switch itself causes, nothing longer.
            companies.some((c) => c.id === pickedThisSession())
            ? pickedThisSession()
            : // Final decisions (Company picker): rks.shippingdesk.in opens straight into RKS (any company address into its company); the picker stays on shippingdesk.in
              (hostKind ? companies.find((c) => (/^rks/i.test(c.name) ? 'rks' : /^fedrex/i.test(c.name) ? 'fedrex' : 'kinetic') === hostKind)?.id ?? null : null)
      // The database decides what the rules return (auth_tenant_id reads profiles.active_tenant_id), and that
      // is ONE value per login, shared by every tab, device and test run. Put it back to this browser's choice
      // before any list loads, otherwise RKS can show Kinetic's rows (or the reverse).
      // On a company's own address every call already names its company (x-sd-company, S2), so the app does not wait for this there.
      if (active && addrKind && tabCompanyKind()) void realignTenant(uid, active).catch(() => undefined)
      else if (active) await realignTenant(uid, active)
      // Same list as before (a quiet re-read when the tab is shown again): keep the same array so nothing re-renders.
      const cur = get().companies
      set({ companies: JSON.stringify(cur) === JSON.stringify(companies) ? cur : companies, activeCompanyId: active, wrongAddress, continueAt: null, companiesLoading: false, companiesError: null })
    } catch (e) {
      failed(e instanceof Error ? e.message : '')
    }
  }),

  setActiveCompany: async (companyId, covered) => {
    const { data: auth } = await supabase.auth.getUser()
    const uid = auth.user?.id
    if (!uid) return
    // The database is the one that matters: auth_tenant_id() reads this
    // column, and refuses a company the person is not a member of.
    const { error } = await supabase
      .from('profiles')
      .update({ active_tenant_id: companyId })
      .eq('id', uid)
    if (error) {
      set({ authError: error.message })
      return
    }
    try {
      sessionStorage.setItem(PICKED_KEY, companyId)
      sessionStorage.setItem('kinetic.introForce', companyId)
      localStorage.setItem(LAST_KEY, companyId)
    } catch {
      /* private window: the chooser simply shows again */
    }

    if (covered) await Promise.race([covered, new Promise((r) => setTimeout(r, 2500))])
    // S3 (2, 3): on shippingdesk.in a picked company opens on its own address (picker card on www, top-bar switch on
    // rks.). The session is shared by every address (S1), so the person arrives signed in.
    // Ameya (19 Dec): when the chooser came up in front of a page (a reload or a link opened in a new tab, where this tab
    // had no company picked yet), the picked company opens that same page, not Home. A switch from the top bar still
    // starts at Home, since the page on screen belongs to the other company.
    const keep = !get().activeCompanyId ? keptPath(window.location.pathname, window.location.search, window.location.hash) : '/'
    const picked = get().companies.find((c) => c.id === companyId)
    // Siddharth 20 Dec: RKS and Fedrex open behind their own colour screen, carried across the reload (lib/companyHandoff.ts)
    const handoff = startHandoff(picked?.kind ?? companyKindOf(picked?.name))
    const target = switchAddressFor(window.location.hostname, picked?.kind ?? null, addressMovesOn())
    if (target) {
      window.location.assign(withHandoffParam(companyAddressUrl(target, movePath(keep)), handoff))
      return
    }

    /* Every store slice was loaded under the previous company. Clearing them
       one by one would be a list someone forgets to update, and a single
       stale booking shown under the wrong company is a GST problem, not a
       cosmetic one. So the session restarts outright (without mutating
       activeCompanyId on the unloading page, so the fresh load plays the intro). */
    if (typeof window !== 'undefined') window.location.assign(keep)
    else set({ activeCompanyId: companyId, viewAsRole: null, previewAs: null })
  },

  signIn: async (identifier, password) => {
    set({ authError: null })
    // SQL 3330 (F36): the database tries the password itself. Only a real wrong password counts towards the lock, and a username's email comes back
    // only with the right password, so a stranger can neither lock a login by calling the page's own functions nor learn an email from a username.
    const who = identifier.trim()
    const fail = (msg: string) => { set({ authError: msg }); return { error: msg } }
    let captcha: string | undefined // first, so a slow tick does not outlive the pass login_check gives (SQL 4006)
    try { captcha = await captchaToken() } catch (e) { return fail((e as Error).message) }
    const chk = await supabase.rpc('login_check', { p_identifier: who, p_password: password })
    if (!chk.error) {
      const d = (chk.data ?? {}) as LockState & { ok?: boolean; email?: string }
      if (!d.ok || !d.email) return fail(lockMessage(d) ?? signInErrorFor(window.location.hostname, 'Invalid login credentials'))
      const { error } = await supabase.auth.signInWithPassword({ email: d.email, password, options: { captchaToken: captcha } })
      return error ? fail(/banned/i.test(error.message) ? 'This login is suspended. Ask an Admin.' : signInErrorFor(window.location.hostname, error.message)) : { error: null }
    }
    if (!/could not find the function|schema cache/i.test(chk.error.message)) return fail('Sign-in could not be checked. Look at your connection and try again.')
    // Until 3330 is applied: the old way.
    const email = who.includes('@') ? who : ((await supabase.rpc('resolve_login', { p_identifier: who })).data as string | null) || who
    const pre = await checkLockout(email)
    if (pre) {
      set({ authError: pre })
      return { error: pre }
    }
    const { error } = await supabase.auth.signInWithPassword({ email, password, options: { captchaToken: captcha } })
    if (error) {
      const locked = await reportFailure(email, error.message)
      const msg = locked ?? signInErrorFor(window.location.hostname, error.message)
      set({ authError: msg })
      return { error: msg }
    }
    return { error: null }
  },

  signOutEverywhere: async () => {
    setPreviewGuard(false)
    signingOut()
    await disablePush() // this browser's phone subscription; the server removes every other device in revoke_all_devices
    // revoke_all_devices records the event (once) while the token is still live, then every session for the user ends.
    await Promise.resolve(supabase.rpc('release_my_invoice_edits')).catch(() => undefined)
    await Promise.resolve(supabase.rpc('revoke_all_devices')).catch(() => undefined)
    await supabase.auth.signOut({ scope: 'global' })
    set({ session: null, profile: null, profileStatus: null, profileLoaded: false, viewAsRole: null, previewAs: null, recoveryMode: false })
  },

  signUp: async (email, password, name) => {
    set({ authError: null })
    let captcha: string | undefined
    try { captcha = await captchaToken() } catch (e) { set({ authError: (e as Error).message }); return { error: (e as Error).message } }
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { name }, captchaToken: captcha },
    })
    if (error) {
      // The 10-account cap is enforced in the `handle_new_user` DB trigger
      // (supabase/migrations/0003_account_limit.sql); Supabase Auth wraps
      // trigger failures in a generic message rather than passing ours through.
      const msg = /account_limit_reached|database error saving new user/i.test(error.message)
        ? 'Account limit reached — this workspace allows a maximum of 10 accounts.'
        : error.message
      set({ authError: msg })
      return { error: msg }
    }
    return { error: null }
  },

  signOut: async () => {
    await endSession(false)
    set({ session: null, profile: null, profileStatus: null, profileLoaded: false, viewAsRole: null, previewAs: null, recoveryMode: false })
  },
  signOutForgetDevice: async () => {
    await endSession(true)
    set({ session: null, profile: null, profileStatus: null, profileLoaded: false, viewAsRole: null, previewAs: null, recoveryMode: false })
  },

  setViewAs: (role) => { setPreviewGuard(false); set({ viewAsRole: role, previewAs: null }) },
  setPreviewAs: (p) => { setPreviewGuard(!!p); set({ previewAs: p, viewAsRole: p ? p.role : null }) },

  // Emails a reset link. `redirectTo` must be an allowed URL in
  // Supabase → Authentication → URL Configuration (add localhost + the
  // deployed origin). Clicking the link returns here and fires
  // PASSWORD_RECOVERY, which flips `recoveryMode` on.
  sendPasswordReset: async (email) => {
    let captcha: string | undefined
    try { captcha = await captchaToken() } catch (e) { return { error: (e as Error).message } }
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: resetRedirectUrl(),
      captchaToken: captcha,
    })
    return { error: error ? error.message : null }
  },

  updatePassword: async (newPassword) => {
    const { error } = await supabase.auth.updateUser({ password: newPassword })
    // after a new password is set, every other device is signed out (Launch kit C)
    if (!error) await supabase.auth.signOut({ scope: 'others' })
    return { error: error ? error.message : null }
  },

  clearRecoveryMode: () => set({ recoveryMode: false }),

  fetchPendingSignups: async () => {
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('status', 'Pending')
      .order('created_at', { ascending: true })
    if (error || !data) return
    set({
      pendingSignups: (data as ProfileRow[]).map((r) => ({
        id: r.id,
        name: r.name,
        email: r.email,
        createdAt: r.created_at,
      })),
    })
  },

  approveSignup: async (userId, role) => {
    const pending = get().pendingSignups.find((p) => p.id === userId)
    const { error } = await supabase
      .from('profiles')
      .update({ role, status: 'Active' })
      .eq('id', userId)
    if (error) return
    const actor = get().profile?.name ?? 'Admin'
    set((s) => ({
      pendingSignups: s.pendingSignups.filter((p) => p.id !== userId),
      audit: pending
        ? logAudit(s.audit, actor, `Approved ${pending.name} (${pending.email}) as ${role}`)
        : s.audit,
    }))
  },

  fetchAccountCount: async () => {
    const { count, error } = await supabase
      .from('profiles')
      .select('*', { count: 'exact', head: true })
    if (error) return
    set({ accountCount: count })
  },

  rejectSignup: async (userId) => {
    const pending = get().pendingSignups.find((p) => p.id === userId)
    const { error } = await supabase
      .from('profiles')
      .update({ status: 'Suspended' })
      .eq('id', userId)
    if (error) return
    const actor = get().profile?.name ?? 'Admin'
    set((s) => ({
      pendingSignups: s.pendingSignups.filter((p) => p.id !== userId),
      audit: pending
        ? logAudit(s.audit, actor, `Rejected signup ${pending.name} (${pending.email})`)
        : s.audit,
    }))
  },

  assignRole: (userId, role) =>
    set((s) => {
      const u = s.users.find((x) => x.id === userId)
      const actor = get().profile?.name ?? 'Admin'
      if (!u || u.role === role) return s
      return {
        users: s.users.map((x) => (x.id === userId ? { ...x, role } : x)),
        audit: logAudit(s.audit, actor, `Role changed for ${u.name}: ${u.role} → ${role}`),
      }
    }),

  setOverride: (userId, key, access) =>
    set((s) => {
      const u = s.users.find((x) => x.id === userId)
      const actor = get().profile?.name ?? 'Admin'
      if (!u) return s
      const overrides = { ...u.overrides }
      if (access === 'inherit') delete overrides[key]
      else overrides[key] = access
      return {
        users: s.users.map((x) => (x.id === userId ? { ...x, overrides } : x)),
        audit: logAudit(s.audit, actor, `Access override for ${u.name}: ${key} → ${access}`),
      }
    }),

  setStatus: (userId, status) =>
    set((s) => {
      const u = s.users.find((x) => x.id === userId)
      const actor = get().profile?.name ?? 'Admin'
      if (!u) return s
      return {
        users: s.users.map((x) => (x.id === userId ? { ...x, status } : x)),
        audit: logAudit(s.audit, actor, `${u.name} set to ${status}`),
      }
    }),

  inviteUser: (input) =>
    set((s) => {
      const actor = get().profile?.name ?? 'Admin'
      const user: AppUser = {
        id: uid(),
        name: input.name,
        email: input.email,
        role: input.role,
        status: 'Invited',
        mfaEnabled: false,
        lastLogin: null,
        overrides: {},
      }
      return {
        users: [...s.users, user],
        audit: logAudit(s.audit, actor, `Invited ${input.name} (${input.email}) as ${input.role}`),
      }
    }),

  removeUser: (userId) =>
    set((s) => {
      const u = s.users.find((x) => x.id === userId)
      const actor = get().profile?.name ?? 'Admin'
      if (!u) return s
      return {
        users: s.users.filter((x) => x.id !== userId),
        audit: logAudit(s.audit, actor, `Removed login for ${u.name} — access revoked, history retained`),
      }
    }),
}))

/** The real signed-in user (Supabase session), or null while checking / signed out. */
export function useCurrentUser(): AppUser | null {
  return useAuthStore((s) => s.profile)
}

/**
 * Whether the signed-in person may decide approvals in the ACTIVE company:
 * an Admin, or somebody an Admin has made an Approver there (spec v2).
 *
 * This only decides what to show. The decision itself is refused by the
 * database for anyone else, so a wrong answer here cannot grant anything.
 */
export function useIsApprover(): boolean {
  const user = useAuthStore((s) => s.profile)
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const companies = useAuthStore((s) => s.companies)
  const activeCompanyId = useAuthStore((s) => s.activeCompanyId)
  if ((viewAsRole ?? user?.role) === 'admin') return true
  if (viewAsRole) return false
  return !!companies.find((c) => c.id === activeCompanyId)?.isApprover
}

// Registered when this file loads, so it runs before any screen's own "tab shown again" refresh and those refreshes wait
// for the company to be put back (they used to read first, and the page was then reloaded to be safe).
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { checkSharedSession(); void guardCompanyWall() } })
}

/**
 * S1: the session cookie is shared by every *.shippingdesk.in address, but each open tab also holds the session in
 * memory. When the tab is shown again: signed out on another address → sign out here too (local only: the server
 * already ended that session); a different person signed in on another address → start this tab again as them.
 */
function checkSharedSession() {
  if (!SHARED_SESSION) return
  const mine = useAuthStore.getState().session
  if (!mine) return
  const raw = cookieStorage.getItem(AUTH_STORAGE_KEY)
  if (raw == null) { void supabase.auth.signOut({ scope: 'local' }); return }
  try {
    const theirs = (JSON.parse(raw) as { user?: { id?: string } } | null)?.user?.id
    if (theirs && theirs !== mine.user.id) window.location.reload()
  } catch { /* unreadable cookie: Supabase itself will treat it as signed out */ }
}

// Two-device fix (Kinetic 18 Dec; RKS and Fedrex kr/072): every database and file call names the company open in this window, so two
// windows with two companies never read or save in each other's. Only companies the person is a staff member of are in `companies`, so portal logins never reach this.
useAuthStore.subscribe((s) => {
  if (!s.previewAs) setPreviewGuard(false) // however the preview ended (a sign-in that ran out too), the guard ends with it
  const active = s.session ? s.companies.find((c) => c.id === s.activeCompanyId) : undefined
  setStaffCompany(active ? active.kind ?? companyKindOf(active.name) : null)
})
