import { useAuthStore, guardCompanyWall } from '../../src/store/useAuthStore'
import { trackedFetch } from '../../src/lib/errorTracking'
import { gateRead, startGateReads, forgetGateReads } from '../../src/lib/gateReads'
import { fire, mkSession, calls, db } from './fakeSupabase'
const tick = () => new Promise((r) => setTimeout(r, 30))
const ok = (c: boolean, m: string) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1 }
;(async () => {
  const s = useAuthStore.getState(); s.initAuth()
  fire('INITIAL_SESSION', mkSession('A'))
  await tick(); await tick()
  let st = useAuthStore.getState()
  ok(!!st.profile && st.activeCompanyId === 'T1' && st.companies.length === 2, 'signed in, RKS open')
  // Opening (Siddharth, 23 Dec, speed): asked twice at once, each list is read once
  const n = (k: string) => calls.filter((c) => c === k).length
  ok(n('memberships') === 2 && n('tenants') === 1, `opening reads each company list once: memberships ${n('memberships')} (roles, simple view), tenants ${n('tenants')}`)
  ok(n('rpc:login_otp_needed') === 1 && n('rpc:otp_needed') === 1, 'both sign-in checks are asked while the companies load')
  ok(n('rpc:data_use_needed') === 0, 'www: the data-use rule waits until the company is known')
  // each gate still gets an answer from the server, and an early answer is used once and only for the same person
  await gateRead('otp_needed', 'U1'); ok(n('rpc:otp_needed') === 1, 'the gate uses the answer already asked for')
  await gateRead('otp_needed', 'U1'); ok(n('rpc:otp_needed') === 2, 'a second look asks the server again')
  forgetGateReads(); startGateReads('U1', true); const early = n('rpc:data_use_needed')
  await gateRead('data_use_needed', 'U2'); ok(n('rpc:data_use_needed') === early + 1, "one person's answer is never used for another")
  const before = { session: st.session, profile: st.profile, companies: st.companies }
  let renders = 0; useAuthStore.subscribe(() => renders++)
  // Tab shown again: Supabase re-announces SIGNED_IN with an equal but new session object
  calls.length = 0
  fire('SIGNED_IN', mkSession('A')); __fireVis()
  await tick(); await tick()
  st = useAuthStore.getState()
  ok(st.session === before.session, 'session object kept on tab return')
  ok(st.profile === before.profile, 'profile object kept on tab return')
  ok(st.companies === before.companies, 'company list kept on tab return')
  ok(st.profileLoaded && !st.companiesLoading && !st.authLoading, 'no loading screen on tab return')
  ok((globalThis as any).__reloads === 0, 'no page reload on tab return')
  console.log('   quiet re-reads:', calls.join(', '))
  // Hourly token refresh: only the session changes
  fire('TOKEN_REFRESHED', mkSession('B')); await tick()
  st = useAuthStore.getState()
  ok(st.session !== before.session && st.session!.access_token === 'B' && st.profile === before.profile, 'token refresh swaps only the session')
  // Another tab switched to Kinetic: coming back puts RKS back, no reload, and data calls wait for it
  db.active = 'T2'
  const order: string[] = []
  ;(globalThis as any).fetch = async (u: string) => { order.push(`fetch ${u.split('/v1/')[1]} (saved=${db.active})`); return new Response('[]', { status: 200 }) }
  const p = guardCompanyWall()
  const f = trackedFetch('https://x.supabase.co/rest/v1/ff_shipments?select=*')
  await p; await f; await tick()
  ok(db.active === 'T1', 'saved company put back to RKS')
  ok(order[0]?.includes('saved=T1') ?? false, 'booking read waited until RKS was put back: ' + order[0])
  ok((globalThis as any).__reloads === 0, 'still no page reload after another tab switched company')
  // A different person signing in on another tab still loads fully
  fire('SIGNED_IN', { ...mkSession('C'), user: { id: 'U9', last_sign_in_at: 'z' } }); await tick()
  ok(useAuthStore.getState().session!.user.id === 'U9', 'a different login is still taken in')
})()
