import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from './supabaseClient'
import { useAuthStore, useCurrentUser } from '../store/useAuthStore'
import { isProfitKey } from './profitKeys'

/**
 * Access plan A3: the keys the signed-in person holds, as the SERVER computed them (my_access()). Screens use this only to hide menus, tabs and buttons;
 * the database refuses the data and the action regardless. While "Preview as user" is on, the previewed person's keys are used instead (person_grants, Admin only).
 * An Admin holds every key. Until migration 0280 is applied the keys are the A1 copy of today's access, so the screens look the same.
 */
export interface MyAccess { can: (key: string) => boolean; /** true if the person holds any key for which the test is true */ any: (test: (key: string) => boolean) => boolean; loaded: boolean; /** kr/018: the keys could not be read, so nobody knows what is open; the page says so instead of "no access" */ failed: boolean }

/**
 * Every screen that calls useAccess() used to fire its own my_access() request, so one page load sent dozens at once. One request per person and
 * company is shared for a few seconds; a later call (tab refocus, company switch) fetches again.
 */
/** my_access() is asked once per person and company and reused for a minute (tab focus and every screen share it); a company switch has its own key. */
const ACCESS_TTL_MS = 60_000
/** Forget the cached keys (call after changing someone's access so the next read is fresh). */
export const forgetAccessCache = () => sharedAccess.clear()
/** kr/018: every screen that uses the keys asks for them again (the Retry button when they could not be read). */
const askers = new Set<() => void>()
export const retryAccess = () => { forgetAccessCache(); askers.forEach((again) => again()) }
const sharedAccess = new Map<string, { at: number; p: PromiseLike<{ data: unknown; error: unknown }> }>()
function myAccessShared(id: string) {
  const hit = sharedAccess.get(id)
  if (hit && Date.now() - hit.at < ACCESS_TTL_MS) return hit.p
  // One real promise. The query object itself asks the server again each time it is awaited, so sharing it shared nothing: every screen that
  // reads the keys sent its own request (about 14 a page; Siddharth, 23 Dec, speed).
  const ask = async () => { const { data, error } = await supabase.rpc('my_access'); return { data: data as unknown, error: error as unknown } }
  // a short break in the line is common on the phone: asked once more before anyone is told
  const p = ask().then((r) => (r.error ? new Promise<void>((go) => setTimeout(go, 1200)).then(ask) : r))
  sharedAccess.set(id, { at: Date.now(), p })
  void Promise.resolve(p).then((r) => { if (r.error) sharedAccess.delete(id) }, () => sharedAccess.delete(id))
  return p
}

/** `skip`: read nothing (a caller that already has the answer from a provider above; keeps hook order the same). */
export function useAccess(skip = false): MyAccess {
  const user = useCurrentUser()
  const company = useAuthStore((s) => s.activeCompanyId)
  const preview = useAuthStore((s) => s.previewAs)
  const [keys, setKeys] = useState<Set<string> | null>(null)
  const [tick, setTick] = useState(0)
  const [failed, setFailed] = useState(false)
  const heldFor = useRef('') // whose keys are in `keys`: a person and company
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') setTick((n) => n + 1) }
    const again = () => { if (!heldFor.current) { setKeys(null); setFailed(false) } setTick((n) => n + 1) }
    document.addEventListener('visibilitychange', onVisible)
    askers.add(again)
    return () => { document.removeEventListener('visibilitychange', onVisible); askers.delete(again) }
  }, [])
  useEffect(() => {
    if (skip) return
    if (!user?.id) { setKeys(new Set()); return }
    let live = true
    void (async () => {
      if (preview) {
        heldFor.current = ''
        setFailed(false)
        const { data, error } = await supabase.rpc('person_grants', { p_user: preview.userId })
        if (!live) return
        const rows = (data as { key: string; granted: boolean; requires: string | null }[] | null) ?? []
        const on = new Set(rows.filter((r) => r.granted).map((r) => r.key))
        setKeys(error ? new Set() : new Set([...on].filter((k) => { const r = rows.find((x) => x.key === k); return !r?.requires || on.has(r.requires) })))
        return
      }
      const { data, error } = await myAccessShared(`${user.id}:${company ?? ''}`)
      if (!live) return
      const mine = `${user.id}:${company ?? ''}`
      if (error) {
        if (user.role === 'admin') { setKeys(null); return }
        // the same person in the same company keeps the keys already read; the database refuses anything that is no longer allowed
        if (heldFor.current !== mine) { heldFor.current = ''; setKeys(new Set()); setFailed(true) }
        return
      }
      heldFor.current = mine
      setFailed(false)
      const next = new Set(((data as { key: string }[] | null) ?? []).map((r) => r.key))
      // Same keys as before (the tab was shown again): keep the same set, so screens that depend on access do not reload.
      setKeys((cur) => (cur && cur.size === next.size && [...next].every((k) => cur.has(k)) ? cur : next))
    })()
    return () => { live = false }
  }, [user?.id, user?.role, company, preview?.userId, tick, skip])
  const admin = !preview && user?.role === 'admin'
  // 1240: profit, margin, loss and rebate keys are Admin only everywhere (also while an Admin previews someone else or views as a role).
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const seesProfit = admin && (!viewAsRole || viewAsRole === 'admin')
  // One stable object per (keys, admin): a new object every render made every effect that listed `access` as a dependency run on every render.
  return useMemo<MyAccess>(() => {
    const ok = (key: string) => seesProfit || !isProfitKey(key)
    return {
      loaded: keys !== null || admin,
      failed: failed && !admin,
      // Admin sees everything even before the list arrives; others see nothing until it does.
      can: (key) => ok(key) && ((admin && keys === null) || (keys?.has(key) ?? false)),
      any: (test) => (admin && keys === null && seesProfit) || (keys ? [...keys].some((k) => ok(k) && test(k)) : false),
    }
  }, [keys, admin, seesProfit, failed])
}

/**
 * KP7 step 2: whether a person's ticks open a module (menu entry or route). Replaces the old role matrix (effectiveAccess) for everyone who is not Admin.
 * Home and Settings stay open to every internal person (Home shows only the cards their ticks allow); Users & Roles is Admin only.
 */
const MODULE_VIEW_KEYS: Record<string, (k: string) => boolean> = {
  nvocc: (k) => k === 'kbookings.nvocc_list.view' || k === 'kb.shipment.view',
  freight: (k) => k === 'bookings.list.view' || k === 'kbookings.ff_list.view' || k === 'rb.shipment.view',
  mnr: (k) => k === 'mnr.jobs.view' || k === 'mnr.fleet.view',
  accounts: (k) => k === 'acc.invoices.view' || k === 'acc.payables.view' || k === 'acc.ageing.view',
  master: (k) => k.startsWith('master.') && k.endsWith('.view'),
  approvals: (k) => k === 'appr.page.view',
  customers: (k) => k === 'cust.list.view',
  agents: (k) => k === 'agent_logins.page.view',
  rks_agents: (k) => k === 'agents.list.view',
  soa: (k) => k === 'soa.page.view',
  reports: (k) => k.startsWith('rep.') && k.endsWith('.view'),
  hr: (k) => k === 'hr.employees.view' || k === 'hr.profile.view' || k === 'hr.leave.view',
  tracker: (k) => k === 'tracker.page.view',
  // Kinetic NVOCC ticks (P1, access catalogue 901–907). Agency agreements stay Admin only (kl_sees_profit), so no tick opens them.
  fleet: (k) => k === 'kl.fleet.view',
  dnd: (k) => k === 'kl.dnd.view' || k === 'kl.amounts.view',
  bl_manifest: (k) => k === 'kl.bl_manifest.view',
  do_desk: (k) => k === 'kl.do_desk.use',
}
/**
 * Access plan (Siddharth, 22 Dec): the bookings LIST is Chitra's (and Admins'). Dhananjay and Sudarshan keep opening one booking from
 * their own pages (Invoicing, MNR, Tracker) or the top search, so the module stays open for them; only the list and its menu entry close.
 */
export function bookingListOpen(module: string, role: string, a: MyAccess): boolean {
  if (module !== 'freight' && module !== 'nvocc') return moduleOpenByTicks(module, role, a)
  if (role === 'admin') return true
  return module === 'freight' ? a.can('bookings.list.view') || a.can('kbookings.ff_list.view') : a.can('kbookings.nvocc_list.view')
}
/** Enquiries (SQL 4087): Admins, and staff who may open a list of bookings. null while the person's rights are still loading. */
export const enquiriesOpen = (role: string, a: MyAccess): boolean => bookingListOpen('freight', role, a) || bookingListOpen('nvocc', role, a)
export function useEnquiriesOpen(): boolean | null {
  const user = useCurrentUser(), viewAs = useAuthStore((s) => s.viewAsRole), roleOnly = useRoleOnlyView(), access = useAccess(), role = String(viewAs ?? user?.role ?? '')
  return role === 'admin' ? true : roleOnly ? true : access.loaded ? enquiriesOpen(role, access) : null
}
/** RKS audit F73: New booking shows only to someone who may open the list it opens from and may make a booking. */
export const mayBookFreight = (role: string, a: MyAccess): boolean => role === 'admin' || (bookingListOpen('freight', role, a) && (a.can('bookings.new.use') || a.can('kbookings.ff_new.use')))
/**
 * The role looked at with "View as role", which is answered by the old role table. Null for "Preview as" one person (kr/072): that person's own ticks
 * are loaded (useAccess), and the preview has to open exactly what the person gets when signed in.
 */
export const useRoleOnlyView = () => useAuthStore((s) => (s.previewAs ? null : s.viewAsRole))
/** The same two answers for a screen: may this person open the Bookings list, and may they make a booking. */
export function useFreightRights(): { list: boolean; book: boolean } {
  const user = useCurrentUser()
  const viewAs = useAuthStore((s) => s.viewAsRole)
  const roleOnly = useRoleOnlyView()
  const access = useAccess()
  const role = String(viewAs ?? user?.role ?? '')
  return { list: !!roleOnly || bookingListOpen('freight', role, access), book: !!roleOnly || mayBookFreight(role, access) }
}
export function moduleOpenByTicks(module: string, role: string, a: MyAccess): boolean {
  if (role === 'admin') return true
  if (role === 'customer' || role === 'agent') return false
  if (module === 'home' || module === 'settings') return true
  const test = MODULE_VIEW_KEYS[module]
  return test ? a.any(test) : false
}
