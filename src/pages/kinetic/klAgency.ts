import { supabase } from '../../lib/supabaseClient'
import { isMissing } from './KlState'
import { klRpc } from './klRelease'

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
  chargeName: string; rate20: number | null; rate40: number | null; rateText: string | null; currency: string
  collectedBy: 'agent' | 'kinetic'; kineticSharePct: number
}
export interface Agreement {
  id: string; ref: string; agentId: string; agentName: string; port: string; status: AgreementStatus; storedStatus: 'draft' | 'active' | 'terminated'
  validFrom: string; validTo: string | null; currency: string
  commissionBasis: CommissionBasis | null; commissionValue: number | null; commissionScope: CommissionScope
  ownHandlingPerBox: number | null; dndKineticSharePct: number | null; freeDaysDry: number | null; freeDaysSpecial: number | null
  paymentTermsDays: number | null; signedCopyName: string | null; note: string | null; endedNote: string | null; replacesId: string | null
  charges: AgreementCharge[]
}
export interface AgentLite { id: string; name: string; code: string | null; ports: string[]; country: string | null }

const today = () => new Date().toISOString().slice(0, 10)
export function daysLeft(a: Agreement): number | null {
  if (!a.validTo) return null
  return Math.round((Date.parse(a.validTo) - Date.parse(today())) / 86400000)
}

type AgrRow = {
  id: string; ref: string; agent_id: string; port: string; status: 'draft' | 'active' | 'terminated'; valid_from: string; valid_to: string | null
  currency: string; commission_basis: CommissionBasis | null; commission_value: number | null; commission_scope: CommissionScope
  own_handling_per_box: number | null; dnd_kinetic_share_pct: number | null; free_days_dry: number | null; free_days_special: number | null
  payment_terms_days: number | null; signed_copy_name: string | null; note: string | null; ended_note: string | null; replaces_id: string | null
  kl_agency_agreement_charges: { sort: number; charge_name: string; rate_20: number | null; rate_40: number | null; rate_text: string | null
    currency: string; collected_by: 'agent' | 'kinetic'; kinetic_share_pct: number }[] | null
}

export async function loadAgents(): Promise<AgentLite[]> {
  const { data } = await supabase.from('agents').select('id, name, code, ports_covered, country').eq('is_test', false).order('name').limit(2000)
  return ((data as { id: string; name: string; code: string | null; ports_covered: string[] | null; country: string | null }[] | null) ?? [])
    .map((a) => ({ id: a.id, name: a.name, code: a.code, ports: a.ports_covered ?? [], country: a.country }))
}

export async function loadAgreements(agents: AgentLite[]): Promise<{ rows: Agreement[]; missing: boolean; error: string | null }> {
  const { data, error } = await supabase.from('kl_agency_agreements')
    .select('id, ref, agent_id, port, status, valid_from, valid_to, currency, commission_basis, commission_value, commission_scope, own_handling_per_box, dnd_kinetic_share_pct, free_days_dry, free_days_special, payment_terms_days, signed_copy_name, note, ended_note, replaces_id, kl_agency_agreement_charges(sort, charge_name, rate_20, rate_40, rate_text, currency, collected_by, kinetic_share_pct)')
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
    signedCopyName: r.signed_copy_name, note: r.note, endedNote: r.ended_note, replacesId: r.replaces_id,
    charges: [...(r.kl_agency_agreement_charges ?? [])].sort((a, b) => a.sort - b.sort).map((c) => ({
      chargeName: c.charge_name, rate20: c.rate_20 == null ? null : Number(c.rate_20), rate40: c.rate_40 == null ? null : Number(c.rate_40),
      rateText: c.rate_text, currency: c.currency, collectedBy: c.collected_by, kineticSharePct: Number(c.kinetic_share_pct),
    })),
  }))
  return { rows, missing: false, error: null }
}

export interface AgreementDraft {
  id?: string; agentId: string; port: string; validFrom: string; validTo: string; currency: string
  commissionBasis: CommissionBasis | ''; commissionValue: string; commissionScope: CommissionScope
  ownHandlingPerBox: string; dndKineticSharePct: string; freeDaysDry: string; freeDaysSpecial: string; paymentTermsDays: string
  signedCopyName: string; note: string
  charges: { chargeName: string; rate20: string; rate40: string; rateText: string; currency: string; collectedBy: 'agent' | 'kinetic'; kineticSharePct: string }[]
}
export const draftFrom = (a?: Agreement): AgreementDraft => ({
  id: a?.id, agentId: a?.agentId ?? '', port: a?.port ?? '', validFrom: a?.validFrom ?? today(), validTo: a?.validTo ?? '', currency: a?.currency ?? 'USD',
  commissionBasis: a?.commissionBasis ?? '', commissionValue: a?.commissionValue?.toString() ?? '', commissionScope: a?.commissionScope ?? 'canvassed_only',
  ownHandlingPerBox: a?.ownHandlingPerBox?.toString() ?? '', dndKineticSharePct: a?.dndKineticSharePct?.toString() ?? '',
  freeDaysDry: a?.freeDaysDry?.toString() ?? '', freeDaysSpecial: a?.freeDaysSpecial?.toString() ?? '', paymentTermsDays: a?.paymentTermsDays?.toString() ?? '',
  signedCopyName: a?.signedCopyName ?? '', note: a?.note ?? '',
  charges: (a?.charges ?? []).map((c) => ({ chargeName: c.chargeName, rate20: c.rate20?.toString() ?? '', rate40: c.rate40?.toString() ?? '', rateText: c.rateText ?? '',
    currency: c.currency, collectedBy: c.collectedBy, kineticSharePct: c.kineticSharePct.toString() })),
})

export async function saveAgreement(d: AgreementDraft) {
  return klRpc('kl_agreement_save', { p: {
    id: d.id ?? '', agent_id: d.agentId, port: d.port, valid_from: d.validFrom, valid_to: d.validTo, currency: d.currency,
    commission_basis: d.commissionBasis, commission_value: d.commissionBasis ? d.commissionValue : '', commission_scope: d.commissionScope,
    own_handling_per_box: d.ownHandlingPerBox, dnd_kinetic_share_pct: d.dndKineticSharePct, free_days_dry: d.freeDaysDry,
    free_days_special: d.freeDaysSpecial, payment_terms_days: d.paymentTermsDays, signed_copy_name: d.signedCopyName, note: d.note,
    charges: d.charges.map((c) => ({ charge_name: c.chargeName, rate_20: c.rate20, rate_40: c.rate40, rate_text: c.rateText, currency: c.currency,
      collected_by: c.collectedBy, kinetic_share_pct: c.kineticSharePct })),
  } })
}

// ---- K17 settlement ----------------------------------------------------------------------------------------------------
export type SettlementStatus = 'draft' | 'sent' | 'finalised' | 'settled'
export interface SettlementRow {
  id: string; agentId: string; agentName: string; month: string; ref: string; currency: string; status: SettlementStatus
  kineticDue: number; agentDue: number; net: number; lines: number; flagged: number; disputed: number; paidAmount: number | null
}
export async function loadSettlements(): Promise<{ rows: SettlementRow[]; missing: boolean; error: string | null }> {
  const r = await klRpc('kl_settlement_list', {})
  if (r.error) return { rows: [], missing: r.missing, error: r.error }
  type Row = { id: string; agent_id: string; agent_name: string; month: string; ref: string; currency: string; status: SettlementStatus; kinetic_due: number; agent_due: number; net: number; lines: number; flagged: number; disputed: number; paid_amount: number | null }
  return { rows: ((r.data as Row[]) ?? []).map((x) => ({ id: x.id, agentId: x.agent_id, agentName: x.agent_name, month: x.month, ref: x.ref, currency: x.currency, status: x.status,
    kineticDue: Number(x.kinetic_due), agentDue: Number(x.agent_due), net: Number(x.net), lines: x.lines, flagged: x.flagged, disputed: x.disputed,
    paidAmount: x.paid_amount == null ? null : Number(x.paid_amount) })), missing: false, error: null }
}

export type LineKind = 'commission' | 'freight_collect' | 'local_charge' | 'handling' | 'dnd_share' | 'manual'
export interface SettlementLine {
  id: string; bookingId: string | null; bookingRef: string | null; kind: LineKind; side: 'Export' | 'Import'; what: string
  agentCollected: number | null; kineticDue: number | null; agentDue: number | null; flagged: boolean; removed: boolean
  agentSays: 'pending' | 'agreed' | 'disputed'; disputeNote: string | null; disputeAt: string | null; adminReply: string | null; repliedAt: string | null
}
export interface SettlementDetail {
  id: string; agentId: string; month: string; ref: string; currency: string; status: SettlementStatus
  sentAt: string | null; finalisedAt: string | null; settledAt: string | null; paidAmount: number | null; paidOn: string | null; paidRef: string | null
  lines: SettlementLine[]
}
export async function loadSettlement(id: string): Promise<{ s: SettlementDetail | null; missing: boolean; error: string | null }> {
  const { data, error } = await supabase.from('kl_settlements')
    .select('id, agent_id, month, ref, currency, status, sent_at, finalised_at, settled_at, paid_amount, paid_on, paid_ref').eq('id', id).maybeSingle()
  if (error) return { s: null, missing: isMissing(error), error: error.message }
  if (!data) return { s: null, missing: false, error: null }
  const l = await supabase.from('kl_settlement_lines')
    .select('id, booking_id, kind, side, what, agent_collected, kinetic_due, agent_due, flagged_no_rate, removed, agent_says, dispute_note, dispute_at, admin_reply, replied_at, created_at')
    .eq('settlement_id', id).order('created_at').limit(2000)
  type L = { id: string; booking_id: string | null; kind: LineKind; side: 'Export' | 'Import'; what: string; agent_collected: number | null; kinetic_due: number | null; agent_due: number | null; flagged_no_rate: boolean; removed: boolean; agent_says: 'pending' | 'agreed' | 'disputed'; dispute_note: string | null; dispute_at: string | null; admin_reply: string | null; replied_at: string | null }
  const ls = (l.data as L[] | null) ?? []
  const ids = [...new Set(ls.map((x) => x.booking_id).filter(Boolean))] as string[]
  const refs = new Map<string, string>()
  if (ids.length) {
    const { data: bs } = await supabase.from('bookings').select('id, booking_ref').in('id', ids)
    for (const b of (bs as { id: string; booking_ref: string }[] | null) ?? []) refs.set(b.id, b.booking_ref)
  }
  const num = (v: number | null) => v == null ? null : Number(v)
  const d = data as { id: string; agent_id: string; month: string; ref: string; currency: string; status: SettlementStatus; sent_at: string | null; finalised_at: string | null; settled_at: string | null; paid_amount: number | null; paid_on: string | null; paid_ref: string | null }
  return { s: { id: d.id, agentId: d.agent_id, month: d.month, ref: d.ref, currency: d.currency, status: d.status, sentAt: d.sent_at, finalisedAt: d.finalised_at,
    settledAt: d.settled_at, paidAmount: num(d.paid_amount), paidOn: d.paid_on, paidRef: d.paid_ref,
    lines: ls.map((x) => ({ id: x.id, bookingId: x.booking_id, bookingRef: x.booking_id ? refs.get(x.booking_id) ?? null : null, kind: x.kind, side: x.side, what: x.what,
      agentCollected: num(x.agent_collected), kineticDue: num(x.kinetic_due), agentDue: num(x.agent_due), flagged: x.flagged_no_rate, removed: x.removed,
      agentSays: x.agent_says, disputeNote: x.dispute_note, disputeAt: x.dispute_at, adminReply: x.admin_reply, repliedAt: x.replied_at })) }, missing: false, error: null }
}

export function totals(lines: SettlementLine[]) {
  const live = lines.filter((l) => !l.removed)
  const kineticDue = live.reduce((s, l) => s + (l.kineticDue ?? 0), 0)
  const agentDue = live.reduce((s, l) => s + (l.agentDue ?? 0), 0)
  return { kineticDue, agentDue, net: kineticDue - agentDue, flagged: live.filter((l) => l.flagged).length, disputed: live.filter((l) => l.agentSays === 'disputed').length, lines: live.length }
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
