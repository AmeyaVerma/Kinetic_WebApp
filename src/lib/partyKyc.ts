import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'
import { docsMissingChanged } from './docsMissing'

/**
 * 1500 (19 Dec, Siddharth change 1): a party's KYC status by its firm type. Full = every must-have paper, Partial = half or more,
 * None = under half (or no firm type yet). Overseas parties read "Not needed". The database decides (party_kyc_row); this file
 * only reads it, so the booking header, the invoice editor and later the blocking (change 5) and the Docs missing column
 * (change 10) all say the same thing.
 */
export type KycStatus = 'Full' | 'Partial' | 'None' | 'Not needed'
export interface KycSummary { partyId: string; firmType: string | null; status: KycStatus; have: number; need: number; missing: string[] }
export interface KycFile { id: string; name: string; path: string; by: string | null; at: string; review: string | null; expiresOn: string | null }
export interface KycItem { key: string; label: string; have: boolean; files: KycFile[] }
export interface KycDetail { status: KycStatus; firmType: string | null; have: number; need: number; missing: string[]; notMsme: boolean; notMsmeBy: string | null; notMsmeAt: string | null; items: KycItem[] }

export const KYC_FIRM_TYPES = ['Private Limited', 'Public Limited', 'LLP', 'Proprietorship', 'Partnership', 'Trust', 'HUF', 'Other'] as const

const EVENT = 'party-kyc-changed'
const cache = new Map<string, KycSummary>()
const isUuid = (v: string | null | undefined): v is string => !!v && /^[0-9a-f-]{36}$/i.test(v)

/** Tell every badge on screen that a party's papers or firm type changed. */
export function kycChanged(partyId: string) {
  cache.delete(partyId)
  window.dispatchEvent(new CustomEvent(EVENT, { detail: partyId }))
  docsMissingChanged() // 1530: a KYC change can clear a proforma's Docs missing list
}

export async function fetchKyc(ids: string[]): Promise<Map<string, KycSummary>> {
  const want = [...new Set(ids.filter(isUuid))]
  const out = new Map<string, KycSummary>()
  const todo = want.filter((id) => { const c = cache.get(id); if (c) out.set(id, c); return !c })
  if (todo.length) {
    const { data } = await supabase.rpc('party_kyc_many', { p_ids: todo })
    for (const r of (data as { party_id: string; firm_type: string | null; status: KycStatus; have_n: number; need_n: number; missing: string[] | null }[] | null) ?? []) {
      const s: KycSummary = { partyId: r.party_id, firmType: r.firm_type, status: r.status, have: r.have_n, need: r.need_n, missing: r.missing ?? [] }
      cache.set(r.party_id, s)
      out.set(r.party_id, s)
    }
  }
  return out
}

/** One party's status; refreshes when kycChanged() is called for it. null while loading or when the user may not see it. */
export function useKyc(partyId: string | null | undefined): KycSummary | null {
  const [s, setS] = useState<KycSummary | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const on = (e: Event) => { if (!partyId || (e as CustomEvent).detail === partyId) setTick((t) => t + 1) }
    window.addEventListener(EVENT, on)
    return () => window.removeEventListener(EVENT, on)
  }, [partyId])
  useEffect(() => {
    let live = true
    if (!isUuid(partyId)) { setS(null); return }
    void fetchKyc([partyId]).then((m) => { if (live) setS(m.get(partyId) ?? null) }, () => undefined)
    return () => { live = false }
  }, [partyId, tick])
  return s
}

export async function fetchKycDetail(partyId: string): Promise<KycDetail | null> {
  const { data, error } = await supabase.rpc('party_kyc', { p_party: partyId })
  if (error || !data) return null
  return data as KycDetail
}

export async function setKyc(partyId: string, change: { firm?: string; notMsme?: boolean }): Promise<string | null> {
  const { error } = await supabase.rpc('party_kyc_set', { p_party: partyId, p_firm: change.firm ?? null, p_not_msme: change.notMsme ?? null })
  if (!error) kycChanged(partyId)
  return error?.message ?? null
}

/** The one line people read: "KYC Partial: missing Company PAN, Cancelled cheque". */
export function kycLine(s: KycSummary | KycDetail): string {
  if (s.status === 'Not needed') return 'KYC not needed (overseas party)'
  if (s.status === 'Full') return 'KYC Full: every paper is in'
  return `KYC ${s.status}${s.need ? ` (${s.have} of ${s.need})` : ''}: missing ${s.missing.join(', ')}`
}

export const KYC_TONE: Record<KycStatus, string> = {
  Full: 'bg-oks text-ok',
  Partial: 'bg-was text-wa',
  None: 'bg-ers text-er',
  'Not needed': 'bg-surface-2 text-muted',
}
