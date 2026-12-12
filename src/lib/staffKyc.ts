import { useEffect, useMemo, useState } from 'react'
import { supabase } from './supabaseClient'
import { useAuthStore } from '../store/useAuthStore'
import { useCompanyKind } from './company'

/**
 * Siddharth 35: staff KYC on first use, without blocking. It reuses the existing KYC store (employee_kyc and employee_kyc_files, the
 * kyc-files bucket and the kyc_* functions); nothing new is stored. A staff member "needs KYC" while their own employee_kyc row is
 * missing, Pending or Rejected. Submitted means it is with an Admin; Approved means done. Admins (and Admin read-only) never need it.
 * Each answer is fetched once and shared for five minutes, so the banner, the warning icon and the page don't each ask again.
 */
export type KycState = 'missing' | 'Pending' | 'Rejected' | 'Submitted' | 'Approved'
const TTL = 5 * 60 * 1000
let mine: { key: string; at: number; p: Promise<{ status: KycState; reason: string | null } | null> } | null = null
let pending: { key: string; at: number; p: Promise<KycPerson[] | null> } | null = null

export interface KycPerson { user_id: string; name: string; status: KycState }
export const kycNeeded = (s: KycState | null | undefined) => s === 'missing' || s === 'Pending' || s === 'Rejected'

/** Call after an upload or a submit, so the banner and the warning icon read the new state. */
export function forgetKycCache() { mine = null; pending = null; listeners.forEach((f) => f()) }
const listeners = new Set<() => void>()

function useRefresh() {
  const [n, setN] = useState(0)
  useEffect(() => { const f = () => setN((x) => x + 1); listeners.add(f); return () => { listeners.delete(f) } }, [])
  return n
}

/** The signed-in staff member's own KYC state at RKS. `needs` is false for Admins, other companies and while loading. */
export function useMyKyc() {
  const uid = useAuthStore((s) => s.session?.user.id ?? null)
  const role = useAuthStore((s) => String(s.profile?.role ?? ''))
  const companyId = useAuthStore((s) => s.activeCompanyId)
  const rks = useCompanyKind() === 'rks'
  const applies = rks && !!uid && !!companyId && role !== '' && role !== 'admin' && role !== 'management'
  const tick = useRefresh()
  const [res, setRes] = useState<{ status: KycState; reason: string | null } | null>(null)
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    if (!applies) { setRes(null); setLoaded(true); return }
    const key = `${uid}:${companyId}`
    if (!mine || mine.key !== key || Date.now() - mine.at > TTL) {
      mine = { key, at: Date.now(), p: Promise.resolve(supabase.from('employee_kyc').select('status, reject_reason').eq('user_id', uid!).eq('tenant_id', companyId!).maybeSingle()).then(({ data, error }) => {
        if (error) return null // table not readable: say nothing rather than nag
        const r = data as { status: string; reject_reason: string | null } | null
        return { status: (r?.status as KycState) ?? 'missing', reason: r?.reject_reason ?? null }
      }, () => null) }
    }
    let live = true
    setLoaded(false)
    void mine.p.then((v) => { if (live) { setRes(v); setLoaded(true) } })
    return () => { live = false }
  }, [applies, uid, companyId, tick])
  return useMemo(() => ({ applies, loaded, status: res?.status ?? null, reason: res?.reason ?? null, needs: applies && loaded && kycNeeded(res?.status) }), [applies, loaded, res])
}

/** For an RKS Admin: the staff members whose KYC is not uploaded yet (missing, Pending or Rejected), from access_people(). */
export function useKycPendingStaff() {
  const role = useAuthStore((s) => String(s.profile?.role ?? ''))
  const companyId = useAuthStore((s) => s.activeCompanyId)
  const rks = useCompanyKind() === 'rks'
  const applies = rks && role === 'admin' && !!companyId
  const tick = useRefresh()
  const [rows, setRows] = useState<KycPerson[]>([])
  useEffect(() => {
    if (!applies) { setRows([]); return }
    const key = companyId!
    if (!pending || pending.key !== key || Date.now() - pending.at > TTL) {
      pending = { key, at: Date.now(), p: Promise.resolve(supabase.rpc('access_people')).then(({ data, error }) => {
        if (error) return null
        return ((data as { user_id: string; name: string | null; email: string | null; role: string; status: string | null; kyc_status: string | null }[]) ?? [])
          .filter((p) => p.role !== 'admin' && p.role !== 'management' && p.status !== 'Suspended' && kycNeeded((p.kyc_status as KycState) ?? 'missing'))
          .map((p) => ({ user_id: p.user_id, name: p.name || p.email || 'Someone', status: ((p.kyc_status as KycState) ?? 'missing') }))
      }, () => null) }
    }
    let live = true
    void pending.p.then((v) => { if (live) setRows(v ?? []) })
    return () => { live = false }
  }, [applies, companyId, tick])
  return rows
}
