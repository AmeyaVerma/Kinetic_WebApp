import { supabase } from '../../lib/supabaseClient'
import { isMissing } from './KlState'
import { klRpc } from './klRelease'
import { cleanCharges, type ChargeRow, type Dir } from './klAgreementRules'
import type { KlSoaSheet, OurRow } from './klSoa'

/**
 * P8 data for K16 Agency agreements, K17 Agent settlement and the Kinetic columns of K18 Agents (file 1009).
 * Agreement terms and statements are Admin only: the tables return nothing to anyone else, and the functions refuse.
 * kl_agents_overview is the one call staff also get: role, ports, agreement ref and end date, portal users, boxes at port;
 * the open SOA comes back null unless the person is an Admin.
 */
export type AgreementStatus = 'draft' | 'active' | 'expired' | 'terminated'
export type CommissionBasis = 'pct_ocean_freight' | 'per_box' | 'per_bl'
export type CommissionScope = 'canvassed_only' | 'all_port_bookings'
export type KlRole = 'nvocc' | 'forwarding' | 'both'
export const ROLE_LABEL: Record<KlRole, string> = { nvocc: 'NVOCC agent', forwarding: 'Forwarding agent', both: 'Both' }

export interface AgreementCharge {
  direction: Dir; chargeName: string; rate20: number | null; rate40: number | null; rateBl: number | null; rateText: string | null; currency: string
  collectedBy: 'agent' | 'kinetic'; us: number; agent: number; port: number
}
export interface SignedFile { path: string; name: string; at: string; by: string | null }
export interface Agreement {
  id: string; ref: string; agentId: string; agentName: string; port: string; status: AgreementStatus; storedStatus: 'draft' | 'active' | 'terminated'
  validFrom: string; validTo: string | null; currency: string
  commissionBasis: CommissionBasis | null; commissionValue: number | null; commissionScope: CommissionScope
  ownHandlingPerBox: number | null; dndKineticSharePct: number | null; freeDaysDry: number | null; freeDaysSpecial: number | null
  paymentTermsDays: number | null; signedFiles: SignedFile[]; note: string | null; endedNote: string | null; replacesId: string | null; updatedAt: string
  charges: AgreementCharge[]
}
export interface AgentLite { id: string; name: string; code: string | null; ports: string[]; country: string | null }

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
export function daysLeft(a: Agreement): number | null {
  if (!a.validTo) return null
  return Math.round((Date.parse(a.validTo) - Date.parse(today())) / 86400000)
}

type AgrRow = {
  id: string; ref: string; agent_id: string; port: string; status: 'draft' | 'active' | 'terminated'; valid_from: string; valid_to: string | null
  currency: string; commission_basis: CommissionBasis | null; commission_value: number | null; commission_scope: CommissionScope
  own_handling_per_box: number | null; dnd_kinetic_share_pct: number | null; free_days_dry: number | null; free_days_special: number | null
  payment_terms_days: number | null; signed_files: SignedFile[] | null; note: string | null; ended_note: string | null; replaces_id: string | null; updated_at: string
  kl_agency_agreement_charges: { sort: number; direction: Dir; charge_name: string; rate_20: number | null; rate_40: number | null; rate_bl: number | null; rate_text: string | null
    currency: string; collected_by: 'agent' | 'kinetic'; kinetic_share_pct: number; agent_share_pct: number; port_share_pct: number }[] | null
}

export async function loadAgents(): Promise<AgentLite[]> {
  const { data } = await supabase.from('agents').select('id, name, code, ports_covered, country').eq('is_test', false).order('name').limit(2000)
  return ((data as { id: string; name: string; code: string | null; ports_covered: string[] | null; country: string | null }[] | null) ?? [])
    .map((a) => ({ id: a.id, name: a.name, code: a.code, ports: a.ports_covered ?? [], country: a.country }))
}

export async function loadAgreements(agents: AgentLite[]): Promise<{ rows: Agreement[]; missing: boolean; error: string | null }> {
  const { data, error } = await supabase.from('kl_agency_agreements')
    .select('id, ref, agent_id, port, status, valid_from, valid_to, currency, commission_basis, commission_value, commission_scope, own_handling_per_box, dnd_kinetic_share_pct, free_days_dry, free_days_special, payment_terms_days, signed_files, note, ended_note, replaces_id, updated_at, kl_agency_agreement_charges(sort, direction, charge_name, rate_20, rate_40, rate_bl, rate_text, currency, collected_by, kinetic_share_pct, agent_share_pct, port_share_pct)')
    .order('valid_from', { ascending: false }).limit(2000)
  if (error) return { rows: [], missing: isMissing(error), error: error.message }
  const names = new Map(agents.map((a) => [a.id, a.name]))
  const t = today()
  const rows = ((data as unknown as AgrRow[]) ?? []).map((r): Agreement => ({
    id: r.id, ref: r.ref, agentId: r.agent_id, agentName: names.get(r.agent_id) ?? '—', port: r.port,
    status: r.status === 'active' && r.valid_to && r.valid_to < t ? 'expired' : r.status, storedStatus: r.status,
    validFrom: r.valid_from, validTo: r.valid_to, currency: r.currency,
    commissionBasis: r.commission_basis, commissionValue: r.commission_value == null ? null : Number(r.commission_value), commissionScope: r.commission_scope,
    ownHandlingPerBox: r.own_handling_per_box == null ? null : Number(r.own_handling_per_box),
    dndKineticSharePct: r.dnd_kinetic_share_pct == null ? null : Number(r.dnd_kinetic_share_pct),
    freeDaysDry: r.free_days_dry, freeDaysSpecial: r.free_days_special, paymentTermsDays: r.payment_terms_days,
    signedFiles: r.signed_files ?? [], note: r.note, endedNote: r.ended_note, replacesId: r.replaces_id, updatedAt: r.updated_at,
    charges: [...(r.kl_agency_agreement_charges ?? [])].sort((a, b) => a.sort - b.sort).map((c) => ({
      direction: c.direction, chargeName: c.charge_name, rate20: c.rate_20 == null ? null : Number(c.rate_20), rate40: c.rate_40 == null ? null : Number(c.rate_40), rateBl: c.rate_bl == null ? null : Number(c.rate_bl),
      rateText: c.rate_text, currency: c.currency, collectedBy: c.collected_by, us: Number(c.kinetic_share_pct), agent: Number(c.agent_share_pct), port: Number(c.port_share_pct),
    })),
  }))
  return { rows, missing: false, error: null }
}

export interface AgreementDraft {
  id?: string; /** when the draft was last saved, as this person saw it: a later save by somebody else is not overwritten */ seen?: string; agentId: string; port: string; validFrom: string; validTo: string; currency: string
  commissionBasis: CommissionBasis | ''; commissionValue: string; commissionScope: CommissionScope
  ownHandlingPerBox: string; dndKineticSharePct: string; freeDaysDry: string; freeDaysSpecial: string; paymentTermsDays: string
  note: string; charges: ChargeRow[]
}
export const draftFrom = (a?: Agreement): AgreementDraft => ({
  id: a?.id, seen: a?.updatedAt, agentId: a?.agentId ?? '', port: a?.port ?? '', validFrom: a?.validFrom ?? today(), validTo: a?.validTo ?? '', currency: a?.currency ?? 'USD',
  commissionBasis: a?.commissionBasis ?? '', commissionValue: a?.commissionValue?.toString() ?? '', commissionScope: a?.commissionScope ?? 'canvassed_only',
  ownHandlingPerBox: a?.ownHandlingPerBox?.toString() ?? '', dndKineticSharePct: a?.dndKineticSharePct?.toString() ?? '',
  freeDaysDry: a?.freeDaysDry?.toString() ?? '', freeDaysSpecial: a?.freeDaysSpecial?.toString() ?? '', paymentTermsDays: a?.paymentTermsDays?.toString() ?? '',
  note: a?.note ?? '', charges: (a?.charges ?? []).map(chargeRow),
})
export const chargeRow = (c: AgreementCharge): ChargeRow => ({ direction: c.direction, chargeName: c.chargeName, rate20: c.rate20?.toString() ?? '', rate40: c.rate40?.toString() ?? '', rateBl: c.rateBl?.toString() ?? '', rateText: c.rateText ?? '',
  currency: c.currency, collectedBy: c.collectedBy, us: String(c.us), agent: String(c.agent), port: String(c.port) })

export async function saveAgreement(d: AgreementDraft) {
  return klRpc('kl_agreement_save', { p: {
    id: d.id ?? '', ...(d.id ? { seen: d.seen ?? '' } : {}), agent_id: d.agentId, port: d.port, valid_from: d.validFrom, valid_to: d.validTo, currency: d.currency,
    commission_basis: d.commissionBasis, commission_value: d.commissionBasis ? d.commissionValue : '', commission_scope: d.commissionScope,
    own_handling_per_box: d.ownHandlingPerBox, dnd_kinetic_share_pct: d.dndKineticSharePct, free_days_dry: d.freeDaysDry,
    free_days_special: d.freeDaysSpecial, payment_terms_days: d.paymentTermsDays, note: d.note, charges: cleanCharges(d.charges),
  } })
}

const FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/png']
/** The signed agreement goes to the Admin-only folder; an older file stays in the list. Returns what went wrong, or null. */
export async function attachSigned(agreementId: string, tenant: string, file: File): Promise<string | null> {
  if (!FILE_TYPES.includes(file.type)) return 'Only a PDF, JPG or PNG can be uploaded.'
  if (file.size > 15 * 1024 * 1024) return 'A file can be at most 15 MB.'
  const path = `${tenant}/soa/agreements/${agreementId}/${Date.now()}-${file.name.replace(/[^A-Za-z0-9._-]+/g, '-')}`
  const up = await supabase.storage.from('ff-doc-files').upload(path, file, { contentType: file.type, upsert: false })
  if (up.error) return `The file could not be uploaded: ${up.error.message}`
  return (await klRpc('kl_agreement_attach', { p_id: agreementId, p_path: path, p_name: file.name })).error
}
export async function openStored(path: string): Promise<string | null> {
  const { data, error } = await supabase.storage.from('ff-doc-files').createSignedUrl(path, 120)
  if (data) { window.open(data.signedUrl, '_blank'); return null }
  return error?.message ?? 'The file could not be opened.'
}
/** Ports as the bookings write them, so an agreement finds its bookings. */
export async function loadPorts(): Promise<string[]> {
  const { data } = await supabase.from('bookings').select('pol, pod').eq('module', 'nvocc').order('created_at', { ascending: false }).limit(2000)
  const out = new Map<string, string>()
  for (const b of (data as { pol: string | null; pod: string | null }[] | null) ?? []) for (const p of [b.pol, b.pod]) if (p?.trim()) out.set(p.trim().toLowerCase(), p.trim())
  return [...out.values()].sort()
}

// ---- K17 settlement ----------------------------------------------------------------------------------------------------
export type SettlementStatus = 'draft' | 'sent' | 'finalised' | 'settled'
export interface SettlementRow {
  id: string; agentId: string; agentName: string; month: string; ref: string; currency: string; status: SettlementStatus
  kineticDue: number; agentDue: number; net: number; lines: number; flagged: number; disputed: number; open: number; bookings: number
}
export async function loadSettlements(): Promise<{ rows: SettlementRow[]; missing: boolean; error: string | null }> {
  const r = await klRpc('kl_settlement_list', {})
  if (r.error) return { rows: [], missing: r.missing, error: r.error }
  type Row = { id: string; agent_id: string; agent_name: string; month: string; ref: string; currency: string; status: SettlementStatus; kinetic_due: number; agent_due: number; net: number; lines: number; flagged: number; disputed: number; open: number; bookings: number }
  return { rows: ((r.data as Row[]) ?? []).map((x) => ({ id: x.id, agentId: x.agent_id, agentName: x.agent_name, month: x.month, ref: x.ref, currency: x.currency, status: x.status,
    kineticDue: Number(x.kinetic_due), agentDue: Number(x.agent_due), net: Number(x.net), lines: x.lines, flagged: x.flagged, disputed: x.disputed,
    open: Number(x.open), bookings: x.bookings })), missing: false, error: null }
}

/** The whole statement in one read (SQL 3541). */
export async function loadSoaSheet(id: string): Promise<{ s: KlSoaSheet | null; missing: boolean; error: string | null }> {
  const r = await klRpc('kl_settlement_sheet', { p_settlement: id })
  return { s: r.error ? null : (r.data as KlSoaSheet), missing: r.missing, error: r.error }
}
/** Our copy only (SQL 3652): what each booking on the statement earned. The database gives it to Admins alone. null when it could not be read. */
export async function loadOurCopy(id: string): Promise<OurRow[] | null> {
  const r = await klRpc('kl_settlement_our_copy', { p_settlement: id })
  return r.error ? null : ((r.data as OurRow[] | null) ?? [])
}
export interface Unsettled { agent_id: string; agent_name: string; settlement_id: string | null; ref: string | null; month: string; state: 'draft' | 'sent' | 'finalised' | 'not started' | 'no agreement'; currency: string | null; open: number | null }
/** Agents whose last month (or an earlier one) is not settled. Empty for anyone who is not an Admin. */
export async function loadUnsettled(agentId?: string): Promise<Unsettled[]> {
  const r = await klRpc('kl_agents_unsettled', { p_agent: agentId ?? null })
  return r.error ? [] : (r.data as Unsettled[] | null) ?? []
}

// ---- K18 agents overview ----------------------------------------------------------------------------------------------
export interface AgentOverview {
  agentId: string; role: KlRole | null; ports: string[]; agreementRef: string | null; agreementStatus: AgreementStatus | null; agreementEnds: string | null
  portalUsers: number; boxesAtPort: number; openSoa: number | null; openSoaCurrency: string | null
}
export async function loadAgentsOverview(): Promise<{ rows: Map<string, AgentOverview>; missing: boolean }> {
  const r = await klRpc('kl_agents_overview', {})
  const rows = new Map<string, AgentOverview>()
  if (r.error) return { rows, missing: r.missing }
  type Row = { agent_id: string; kl_role: KlRole | null; ports: string[] | null; agreement_ref: string | null; agreement_status: AgreementStatus | null; agreement_ends: string | null; portal_users: number; boxes_at_port: number; open_soa: number | null; open_soa_currency: string | null }
  for (const x of (r.data as Row[]) ?? []) rows.set(x.agent_id, { agentId: x.agent_id, role: x.kl_role, ports: x.ports ?? [], agreementRef: x.agreement_ref,
    agreementStatus: x.agreement_status, agreementEnds: x.agreement_ends, portalUsers: x.portal_users, boxesAtPort: x.boxes_at_port,
    openSoa: x.open_soa == null ? null : Number(x.open_soa), openSoaCurrency: x.open_soa_currency })
  return { rows, missing: false }
}

export const money = (cur: string, v: number | null | undefined) => v == null ? '' : `${cur} ${v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
export const plain = (v: number | null | undefined) => v == null ? '' : v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
