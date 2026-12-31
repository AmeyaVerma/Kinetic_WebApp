import { playMoment } from './moments'
import { useEffect } from 'react'
import { create } from 'zustand'
import { supabase } from './supabaseClient'
import { useAuthStore } from '../store/useAuthStore'
import { useCompanyKind } from './company'
import { onceAWhile } from './coalesce'
import { featureOn, useFeature } from './features'
import { shortName, type ApprovalBase } from './invoiceApprovals'

/**
 * BL approvals (the owner, 26 Dec, SQL 3740): the BLs that wait for an Admin's yes, on the same screen as the invoice approvals. The request, the rule (one Admin) and
 * the signature are those of 3500 and 3720; this file reads the lists and says where a BL stands.
 */
export const BL_APPROVALS_PATH = '/bl-approvals'
export const blApprovalAt = (id: string) => `${BL_APPROVALS_PATH}?open=${id}`

export interface BlRequest extends ApprovalBase {
  bl_id: string; booking_id: string; /** Original, Surrender, Seaway, Express */ doc_kind: string; role: 'House' | 'Master'; route: string; bl_status: 'Draft' | 'Issued' | 'Released' | 'Cancelled'
  /** why the customer's yes to the draft is still missing (SQL 3820); null = it is there, or not asked for */ customer?: string | null
}

/** Kinetic, once the switch is on. RKS counts every switch as on, so the company is asked too. */
export function useBlApprovalsOn(): boolean { const on = useFeature('bl_approval_screen'); return useCompanyKind() === 'kinetic' && on }

const CHANGED = 'kl-bl-approvals'
/** Tells the menu's number and Home to read again. */
export const blApprovalsChanged = () => window.dispatchEvent(new Event(CHANGED))

export async function blApprovalList(): Promise<{ rows: BlRequest[]; error: string | null }> {
  const { data, error } = await supabase.rpc('kl_bl_approval_list')
  return { rows: Array.isArray(data) ? (data as BlRequest[]) : [], error: error ? error.message : null }
}
/** Sends it: the request as before, and what the BL says now, so that the next time only the changes have to be read. */
export async function sendBl(blId: string, shown: Record<string, string> | null, note = ''): Promise<string | null> {
  const { error } = featureOn('bl_approval_screen') ? await supabase.rpc('kl_bl_send', { p_bl: blId, p_note: note || null, p_shown: shown }) : await supabase.rpc('kl_bl_send_for_approval', { p_bl: blId })
  if (!error) { blApprovalsChanged(); playMoment('sent', 'BL sent for approval') }
  return error?.message ?? null
}
export async function sayOnBl(approvalId: string, comment: string, withYes = false): Promise<string | null> {
  const { error } = await supabase.rpc('kl_bl_approval_say', { p_approval: approvalId, p_comment: comment, p_with_yes: withYes })
  return error?.message ?? null
}
export async function blRoundBefore(approvalId: string): Promise<{ was: Record<string, string> | null; was_at: string } | null> {
  const { data } = await supabase.rpc('kl_bl_round_before', { p_approval: approvalId })
  return data as { was: Record<string, string> | null; was_at: string } | null
}

/** Sent back to the person who made it, or changed since: it is sent again from the BL. */
export const blToRedo = (r: BlRequest): boolean => r.latest && r.bl_status === 'Draft' && (r.status === 'Rejected' || r.status === 'Changed')
export function splitBls(all: BlRequest[]) {
  const you = all.filter((r) => r.for_me || (r.sent_by_me && blToRedo(r)))
  const waiting = all.filter((r) => r.status === 'Waiting' && !r.for_me)
  return { you, waiting, done: all.filter((r) => r.latest && r.status !== 'Waiting' && !you.includes(r)) }
}
/** Closed by the customer's answer or by a new draft (SQL 3820), not by a person: the words say why. */
export const blClosedItself = (r: BlRequest): string | null => (r.status === 'Rejected' && r.people[0]?.name === 'Admin' && r.people[0].comment ? r.people[0].comment : null)
/** One short line on where it stands. */
export function blStateLine(r: BlRequest): string {
  if (r.status === 'Waiting') return r.for_me ? 'Waiting for you' : 'Waiting for an Admin'
  if (r.status === 'Rejected') return blClosedItself(r)?.replace(/\.$/, '') ?? `Sent back by ${shortName(r.people[0]?.name ?? 'an Admin')}`
  if (r.status === 'Changed') return 'Changed after it was sent'
  if (r.status === 'Withdrawn') return 'The BL is cancelled'
  return r.bl_status === 'Issued' || r.bl_status === 'Released' ? 'Approved and issued' : 'Approved'
}
/** The address may name the request or the BL; an alert of an earlier round opens the newest one. */
export function findBl(rows: BlRequest[], id: string): BlRequest | null {
  const hit = rows.find((r) => r.id === id) ?? rows.find((r) => r.bl_id === id && r.latest)
  return hit && !hit.latest ? rows.find((r) => r.bl_id === hit.bl_id && r.latest) ?? hit : hit ?? null
}

/** How many BLs wait for this Admin: one number, read once for the menu, Home and the MD view together. */
const useCount = create<{ of: string; n: number | null }>(() => ({ of: '', n: null }))
let watching = 0, stop: (() => void) | null = null
const once = onceAWhile(async (of) => {
  const { data, error } = await supabase.rpc('kl_bl_approval_count')
  if (!error) useCount.setState({ of, n: Number(data ?? 0) })
  return !error
})
const ask = (again: boolean) => { if (document.visibilityState === 'visible') once(useAuthStore.getState().activeCompanyId ?? '', again) }
const read = () => ask(true)
/** undefined until it is read, and wherever the screen is off. */
export function useBlApprovalCount(): number | undefined {
  const on = useBlApprovalsOn(), company = useAuthStore((s) => s.activeCompanyId)
  useEffect(() => {
    if (!on) return
    if (!watching++) {
      const t = window.setInterval(read, 120_000)
      window.addEventListener(CHANGED, read); document.addEventListener('visibilitychange', read)
      stop = () => { window.clearInterval(t); window.removeEventListener(CHANGED, read); document.removeEventListener('visibilitychange', read) }
    }
    ask(false)
    return () => { if (!--watching) { stop?.(); stop = null } }
  }, [on, company])
  const c = useCount()
  return on && c.of === (company ?? '') && c.n !== null ? c.n : undefined
}
