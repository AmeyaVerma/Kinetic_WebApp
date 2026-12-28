import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'
import { useAuthStore } from '../store/useAuthStore'
import { companyKindFrom } from './company'

/** How long an Admin's go-ahead lasts: 10 days at RKS and Kinetic (Siddharth, 28 Dec), 30 at Fedrex. The database says the same (SQL 4022). */
export const kycAllowDays = (): number => { const s = useAuthStore.getState(); return companyKindFrom(s.companies.find((c) => c.id === s.activeCompanyId)) === 'fedrex' ? 30 : 10 }

/**
 * 1510 (19 Dec, Siddharth change 5): the block on Partial or No KYC. The database decides (triggers on bookings, proformas,
 * tax invoices and issued documents); this file only reads it so screens can grey the button and say why before anyone
 * presses it. The block is per company and stays off until an Admin turns it on in Settings > Company.
 *  - A booking made before the block was turned on, or made under an override, keeps running: red banner, nothing stopped.
 *  - An Admin can allow one party for 10 days (Fedrex 30), with a reason. It ends by itself. The live list is on the Admin home.
 */
export interface KycBlockSettings { on: boolean; since: string | null; by: string | null }
export interface PartyGate { partyId: string; status: string; missing: string[]; enforced: boolean; blocked: boolean; overrideUntil: string | null; overrideReason: string | null; overrideBy: string | null }
export interface FfGate { partyId: string; partyName: string | null; status: string; missing: string[]; enforced: boolean; running: boolean; banner: boolean; blocked: boolean; overrideUntil: string | null; overrideReason: string | null; overrideBy: string | null }
export interface KycOverride { id: string; partyId: string; partyName: string; status: string; missing: string[]; reason: string; grantedBy: string | null; grantedAt: string; expiresAt: string; endedAt: string | null; endedBy: string | null; active: boolean; daysLeft: number }

const EVENT = 'kyc-block-changed'
const isUuid = (v: string | null | undefined): v is string => !!v && /^[0-9a-f-]{36}$/i.test(v)

/** Tell every gate on screen to read again (override given or ended, switch turned, papers uploaded). */
export function kycBlockChanged() { window.dispatchEvent(new CustomEvent(EVENT)) }

function useTick() {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const on = () => setTick((t) => t + 1)
    window.addEventListener(EVENT, on)
    window.addEventListener('party-kyc-changed', on) // papers uploaded on the KYC checklist (partyKyc.kycChanged)
    return () => { window.removeEventListener(EVENT, on); window.removeEventListener('party-kyc-changed', on) }
  }, [])
  return tick
}

export function useKycBlockSettings(): KycBlockSettings | null {
  const [s, setS] = useState<KycBlockSettings | null>(null)
  const tick = useTick()
  useEffect(() => {
    let live = true
    void supabase.rpc('kyc_block_settings').then(({ data }) => { if (live) setS((data as KycBlockSettings | null) ?? null) }, () => undefined)
    return () => { live = false }
  }, [tick])
  return s
}

/** One party (a customer or bill-to): blocked now or not, why, and any override. null while loading. */
export function usePartyGate(partyId: string | null | undefined): PartyGate | null {
  const [g, setG] = useState<PartyGate | null>(null)
  const tick = useTick()
  useEffect(() => {
    let live = true
    if (!isUuid(partyId)) { setG(null); return }
    void supabase.rpc('party_kyc_gate', { p_ids: [partyId] }).then(({ data }) => {
      const r = ((data as Record<string, unknown>[] | null) ?? [])[0]
      if (!live) return
      setG(r ? {
        partyId: r.party_id as string, status: r.status as string, missing: (r.missing as string[] | null) ?? [], enforced: !!r.enforced,
        blocked: !!r.blocked, overrideUntil: (r.override_until as string | null) ?? null, overrideReason: (r.override_reason as string | null) ?? null, overrideBy: (r.override_by as string | null) ?? null,
      } : null)
    }, () => undefined)
    return () => { live = false }
  }, [partyId, tick])
  return g
}

/** One booking: is its customer blocked, and is this a running booking (red banner, nothing stopped). */
export function useFfGate(ffDbId: string | null | undefined): FfGate | null {
  const [g, setG] = useState<FfGate | null>(null)
  const tick = useTick()
  useEffect(() => {
    let live = true
    if (!isUuid(ffDbId)) { setG(null); return }
    void supabase.rpc('ff_kyc_gate', { p_ff: ffDbId }).then(({ data }) => {
      if (!live) return
      const r = data as (Omit<FfGate, 'missing'> & { missing: string[] | null }) | null
      setG(r ? { ...r, missing: r.missing ?? [] } : null)
    }, () => undefined)
    return () => { live = false }
  }, [ffDbId, tick])
  return g
}

/**
 * 1730 (Kinetic NVOCC): the same answer as useFfGate, for a Kinetic NVOCC booking (bookings table) through kl_booking_kyc_gate.
 * null while loading, when the customer is only a typed name, or before SQL 1730 is applied (the screens then grey nothing).
 */
export function useKlBookingGate(bookingDbId: string | null | undefined): FfGate | null {
  const [g, setG] = useState<FfGate | null>(null)
  const tick = useTick()
  useEffect(() => {
    let live = true
    if (!isUuid(bookingDbId)) { setG(null); return }
    void supabase.rpc('kl_booking_kyc_gate', { p_booking: bookingDbId }).then(({ data, error }) => {
      if (!live) return
      const r = error ? null : data as (Omit<FfGate, 'missing'> & { missing: string[] | null }) | null
      setG(r ? { ...r, missing: r.missing ?? [] } : null)
    }, () => undefined)
    return () => { live = false }
  }, [bookingDbId, tick])
  return g
}

/** The reason on a greyed button: "KYC None for Royale Impex. Missing: Company PAN, GST certificate." */
export function blockReason(g: { status: string; missing: string[]; partyName?: string | null }, name?: string | null): string {
  const who = g.partyName ?? name
  return `KYC ${g.status}${who ? ` for ${who}` : ''}. Missing: ${g.missing.length ? g.missing.join(', ') : 'papers'}. Upload the papers on the party's KYC checklist, or ask an Admin to allow ${kycAllowDays()} days.`
}

export async function setKycBlock(on: boolean): Promise<{ settings?: KycBlockSettings; error?: string }> {
  const { data, error } = await supabase.rpc('kyc_block_set', { p_on: on })
  if (error) return { error: error.message }
  kycBlockChanged()
  return { settings: data as KycBlockSettings }
}

export async function grantOverride(partyId: string, reason: string): Promise<string | null> {
  const { error } = await supabase.rpc('kyc_override_grant', { p_party: partyId, p_reason: reason })
  if (!error) kycBlockChanged()
  return error?.message ?? null
}

export async function endOverride(id: string): Promise<string | null> {
  const { error } = await supabase.rpc('kyc_override_end', { p_id: id })
  if (!error) kycBlockChanged()
  return error?.message ?? null
}

export function useOverrides(enabled: boolean): { rows: KycOverride[] | null; reload: () => void } {
  const [rows, setRows] = useState<KycOverride[] | null>(null)
  const tick = useTick()
  const [own, setOwn] = useState(0)
  useEffect(() => {
    let live = true
    if (!enabled) { setRows(null); return }
    void supabase.rpc('kyc_overrides_list').then(({ data }) => {
      if (!live) return
      setRows(((data as Record<string, unknown>[] | null) ?? []).map((r) => ({
        id: r.id as string, partyId: r.party_id as string, partyName: (r.party_name as string) ?? 'Party', status: r.status as string,
        missing: (r.missing as string[] | null) ?? [], reason: r.reason as string, grantedBy: (r.granted_by as string | null) ?? null,
        grantedAt: r.granted_at as string, expiresAt: r.expires_at as string, endedAt: (r.ended_at as string | null) ?? null,
        endedBy: (r.ended_by as string | null) ?? null, active: !!r.active, daysLeft: Number(r.days_left) || 0,
      })))
    }, () => undefined)
    return () => { live = false }
  }, [enabled, tick, own])
  return { rows, reload: () => setOwn((n) => n + 1) }
}

/** SQL 2890 (Siddharth, 23 Dec): the block stays unless an Admin approves; staff send the request, and can send it again. */
export interface KycRequest { id: string; status: 'Pending' | 'Approved' | 'Rejected'; reason: string; by: string; at: string; decided_by: string | null; decided_at: string | null; note: string | null }
export interface KycRequestWaiting { id: string; party_id: string; party: string | null; status: string; missing: string[] | null; reason: string; by: string; at: string; times: number }

export function useKycRequest(partyId: string, enabled: boolean): KycRequest | null | undefined {
  const [r, setR] = useState<KycRequest | null>()
  const tick = useTick()
  useEffect(() => {
    if (!enabled || !isUuid(partyId)) return
    let live = true
    void supabase.rpc('kyc_override_request_for', { p_party: partyId }).then(({ data }) => { if (live) setR((data as KycRequest | null) ?? null) }, () => undefined)
    return () => { live = false }
  }, [partyId, enabled, tick])
  return r
}
export function useKycRequestsWaiting(enabled: boolean): KycRequestWaiting[] {
  const [rows, setRows] = useState<KycRequestWaiting[]>([])
  const tick = useTick()
  useEffect(() => {
    if (!enabled) { setRows([]); return }
    let live = true
    void supabase.rpc('kyc_override_requests_waiting').then(({ data }) => { if (live) setRows(Array.isArray(data) ? (data as KycRequestWaiting[]) : []) }, () => undefined)
    return () => { live = false }
  }, [enabled, tick])
  return rows
}
export async function askOverride(partyId: string, reason: string | null): Promise<{ ok: boolean; text: string }> {
  const { data, error } = await supabase.rpc('kyc_override_ask', { p_party: partyId, p_reason: reason })
  if (!error) kycBlockChanged()
  return { ok: !error, text: error?.message ?? String(data) }
}
export async function decideOverride(id: string, ok: boolean, note: string | null): Promise<{ ok: boolean; text: string }> {
  const { data, error } = await supabase.rpc('kyc_override_decide', { p_id: id, p_ok: ok, p_note: note })
  if (!error) kycBlockChanged()
  return { ok: !error, text: error?.message ?? String(data) }
}
