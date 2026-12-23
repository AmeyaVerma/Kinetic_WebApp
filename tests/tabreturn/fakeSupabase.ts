// Fake Supabase client for the tab-return test.
export const calls: string[] = []
// the shared sign-in names the store reads (added to supabaseClient for the subdomains; the fake was missing them and the test could not run)
export const AUTH_STORAGE_KEY = 'sb-x-auth-token'
export const SHARED_SESSION = false
let cb: ((e: string, s: unknown) => void) | null = null
export const db = { active: 'T1' }
const profileRow = { id: 'U1', name: 'Siddharth', email: 'x@y', role: 'admin', status: 'Active', mfa_enabled: false, active_tenant_id: 'T1', tenant_id: 'T1' }
export const mkSession = (tok: string) => ({ access_token: tok, refresh_token: 'r', expires_at: 9e9, user: { id: 'U1', last_sign_in_at: '2026-12-18T10:00:00Z' } })
export const fire = (e: string, s: unknown) => cb!(e, s)
function q(table: string) {
  const st: { upd?: unknown } = {}
  const chain: any = {
    select: () => chain, eq: () => chain, in: () => chain, order: () => chain,
    update: (v: unknown) => { st.upd = v; return chain },
    maybeSingle: () => Promise.resolve({ data: table === 'profiles' ? { ...profileRow, active_tenant_id: db.active } : null, error: null }),
    single: () => chain.maybeSingle(),
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => {
      calls.push(`${table}${st.upd ? ':update' : ''}`)
      if (st.upd) db.active = (st.upd as { active_tenant_id: string }).active_tenant_id
      const data = table === 'memberships' ? [{ tenant_id: 'T1', role: 'admin', is_approver: true, tenants: { id: 'T1', name: 'RKS Global Logistics', ff_rks_rules: true } }, { tenant_id: 'T2', role: 'admin', is_approver: true, tenants: { id: 'T2', name: 'Kinetic Line', ff_rks_rules: false } }]
        : table === 'tenants' ? [{ id: 'T1', ticks_on: true }, { id: 'T2', ticks_on: false }] : table === 'profiles' ? [{ ...profileRow, active_tenant_id: db.active }] : []
      return Promise.resolve({ data, error: null }).then(res, rej)
    },
  }
  return chain
}
export const supabase: any = {
  from: (t: string) => q(t),
  rpc: (n: string) => { calls.push(`rpc:${n}`); return Promise.resolve({ data: n === 'portal_login_check' ? 'staff' : null, error: null }) },
  auth: {
    getSession: () => Promise.resolve({ data: { session: mkSession('A') } }),
    getUser: () => Promise.resolve({ data: { user: { id: 'U1' } } }),
    onAuthStateChange: (f: any) => { cb = f; return { data: { subscription: { unsubscribe() {} } } } },
  },
}
