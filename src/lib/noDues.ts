import { supabase } from './supabaseClient'
import { useAuthStore } from '../store/useAuthStore'
import { uploadProblem } from './uploadRules'

/**
 * No-dues certificates per financial year (19 Dec 2026, Siddharth change 3; SQL 1550). The database works out who is on each
 * year's list (every customer with a sales invoice and every vendor with a bill dated in that year) and keeps one status per party:
 * Not asked, Asked on mail (date and who), Received (the certificate uploaded). Nothing here sends mail.
 */
export type NoDuesStatus = 'Not asked' | 'Asked on mail' | 'Received'

export interface NoDuesYear { fyCode: string; label: string; ended: boolean; parties: number; notAsked: number; asked: number; received: number; chase: number }
export interface NoDuesRow {
  key: string; partyId: string | null; name: string; side: string; invoices: number; bills: number; status: NoDuesStatus
  askedOn: string | null; askedBy: string | null; receivedOn: string | null; receivedBy: string | null
  filePath: string | null; fileName: string | null; note: string | null; daysWaiting: number | null; chase: boolean
}
export interface NoDuesPartyYear {
  fyCode: string; label: string; status: NoDuesStatus; askedOn: string | null; askedBy: string | null
  receivedOn: string | null; receivedBy: string | null; filePath: string | null; fileName: string | null; chase: boolean
}

type Rec = Record<string, unknown>
const s = (v: unknown) => (v == null ? null : String(v))
const n = (v: unknown) => Number(v ?? 0) || 0

export const NO_DUES_BUCKET = 'no-dues-files'
/** The day a chase comes back on the bell: 15 days after asking (SQL 1550). */
export const NO_DUES_CHASE_DAYS = 15

export async function fetchNoDuesYears(): Promise<NoDuesYear[]> {
  const { data, error } = await supabase.rpc('no_dues_years')
  if (error) throw new Error(error.message)
  return ((data as Rec[]) ?? []).map((r) => ({
    fyCode: String(r.fy_code), label: String(r.label), ended: !!r.ended, parties: n(r.parties), notAsked: n(r.not_asked),
    asked: n(r.asked), received: n(r.received), chase: n(r.chase),
  }))
}

export async function fetchNoDuesList(fy: string): Promise<NoDuesRow[]> {
  const { data, error } = await supabase.rpc('no_dues_list', { p_fy: fy })
  if (error) throw new Error(error.message)
  return ((data as Rec[]) ?? []).map((r) => ({
    key: String(r.party_key), partyId: s(r.party_id), name: String(r.party_name ?? ''), side: String(r.side ?? ''),
    invoices: n(r.invoices), bills: n(r.bills), status: String(r.status) as NoDuesStatus,
    askedOn: s(r.asked_on), askedBy: s(r.asked_by_name), receivedOn: s(r.received_on), receivedBy: s(r.received_by_name),
    filePath: s(r.file_path), fileName: s(r.file_name), note: s(r.note), daysWaiting: r.days_waiting == null ? null : n(r.days_waiting), chase: !!r.chase,
  }))
}

export async function fetchNoDuesForParty(partyId: string): Promise<NoDuesPartyYear[]> {
  const { data, error } = await supabase.rpc('no_dues_for_party', { p_party: partyId })
  if (error) return []
  return ((data as Rec[]) ?? []).map((r) => ({
    fyCode: String(r.fy_code), label: String(r.label), status: String(r.status) as NoDuesStatus,
    askedOn: s(r.asked_on), askedBy: s(r.asked_by_name), receivedOn: s(r.received_on), receivedBy: s(r.received_by_name),
    filePath: s(r.file_path), fileName: s(r.file_name), chase: !!r.chase,
  }))
}

export interface NoDuesBanner { fyCode: string; label: string; notAsked: number; parties: number }
export async function fetchNoDuesBanner(): Promise<NoDuesBanner | null> {
  const { data, error } = await supabase.rpc('no_dues_banner')
  if (error) return null
  const r = ((data as Rec[]) ?? [])[0]
  return r ? { fyCode: String(r.fy_code), label: String(r.label), notAsked: n(r.not_asked), parties: n(r.parties) } : null
}

/** Mark parties Asked on mail on a date (one or many), or back to Not asked. Returns an error message or null. */
export async function markNoDues(fy: string, keys: string[], action: 'asked' | 'reset', on?: string, note?: string): Promise<string | null> {
  const { error } = await supabase.rpc('no_dues_mark', { p_fy: fy, p_keys: keys, p_action: action, p_on: on || null, p_note: note || null })
  if (!error) noDuesChanged()
  return error ? error.message : null
}

const safeName = (name: string) => name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80)

/** Upload the certificate and mark the party Received. Returns an error message or null. */
export async function receiveNoDues(fy: string, key: string, file: File, on?: string): Promise<string | null> {
  const p = uploadProblem(file)
  if (p) return p
  const tenant = useAuthStore.getState().activeCompanyId
  if (!tenant) return 'Open a company first.'
  const path = `${tenant}/${fy}/${Date.now()}-${safeName(file.name)}`
  const up = await supabase.storage.from(NO_DUES_BUCKET).upload(path, file, { upsert: false })
  if (up.error) return up.error.message
  const { error } = await supabase.rpc('no_dues_mark', { p_fy: fy, p_keys: [key], p_action: 'received', p_on: on || null, p_path: path, p_name: file.name })
  if (!error) noDuesChanged()
  return error ? error.message : null
}

export async function noDuesFileUrl(path: string): Promise<string | null> {
  const { data } = await supabase.storage.from(NO_DUES_BUCKET).createSignedUrl(path, 120)
  return data?.signedUrl ?? null
}

/** Screens that show a no-dues status (the banner, a party card) listen for this and read again. */
export const NO_DUES_EVENT = 'no-dues-changed'
export function noDuesChanged() { window.dispatchEvent(new Event(NO_DUES_EVENT)) }

export const NO_DUES_TONE: Record<NoDuesStatus, 'ok' | 'wa' | 'nu'> = { 'Not asked': 'nu', 'Asked on mail': 'wa', Received: 'ok' }
