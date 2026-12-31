import { playMoment } from './moments'
import { useCallback, useEffect, useState } from 'react'
import { create } from 'zustand'
import { supabase } from './supabaseClient'
import { useAuthStore } from '../store/useAuthStore'
import { onceAWhile } from './coalesce'
import { useCompanyKind } from './company'
import { approvalStates, type ApprovalBase, type ApprovalKind, type ApprovalRequest, type ApprovalState } from './invoiceApprovalStates'

export { approvalStates } from './invoiceApprovalStates'
export type { ApprovalBase, ApprovalKind, ApprovalPerson, ApprovalRequest, ApprovalState } from './invoiceApprovalStates'

/**
 * RKS invoice approvals (Siddharth, 22 Dec 2026, SQL 2660): only a proforma needs them (SQL 2840). Sudarshan makes it,
 * Seema and Siddharth check it in any order, and Capt. Khurana decides last. The block and the record are kept by the database; this file only reads and asks.
 * Before SQL 2660 is on the database every reader here answers "nothing", so the invoice screens look and work as they did.
 */
export const APPROVALS_PATH = '/invoice-approvals'

export type ApprovalSetup = Record<ApprovalKind, boolean> & { people: string[] }

/** "Seema", "Siddharth", "Capt. Khurana": how the three are named on a small line. */
export const shortName = (n: string): string => {
  // SQL 2840: a person who is not an Admin gets "Checker 1", "Checker 2", "Final Checker" in place of the approvers' names
  if (isStepLabel(n)) return n.trim()
  const w = n.trim().split(/\s+/)
  return /^capt\.?$/i.test(w[0] ?? '') && w.length > 1 ? `Capt. ${w[w.length - 1]}` : w[0] ?? ''
}
export const isStepLabel = (n: string | null | undefined): boolean => /^(step \d+|checker \d+|final checker)$/i.test(String(n ?? '').trim())
/** SQL 2840: Checker 1 and Checker 2 decide in any order, then the Final Checker. Who can decide now. */
export const turnOf = (r: ApprovalRequest) => {
  const open = r.people.filter((p) => !p.decision), checkers = open.filter((p) => p.step < 3)
  return checkers.length ? checkers : open
}
/** "waiting for Seema and Siddharth"; staff, who see no names, read "waiting for Checker 1 and Checker 2". */
export const waitingLine = (r: ApprovalRequest): string => `waiting for ${turnOf(r).map((p) => shortName(p.name)).join(' and ') || 'the approver'}`
/** Staff see roles in place of names; the person who sent it is then the Maker. */
export const staffView = (r: ApprovalBase): boolean => r.people.some((p) => isStepLabel(p.name))

/** The total as the invoice PDF prints it: 3,09,938.00 in rupees, 309,938.00 in any other currency. */
export const requestTotal = (r: Pick<ApprovalRequest, 'total' | 'currency'>): string =>
  Number(r.total || 0).toLocaleString(r.currency === 'INR' ? 'en-IN' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** One short line on where a request stands. */
export function stateLine(r: ApprovalRequest): string {
  if (r.status === 'Waiting') return r.for_me ? 'Waiting for you' : waitingLine(r).replace(/^w/, 'W')
  if (r.status === 'Rejected') {
    const who = r.people.find((p) => p.decision === 'Rejected')?.name ?? 'an approver'
    return `Rejected by ${/^final/i.test(who) ? 'the ' : ''}${shortName(who)}`
  }
  if (r.status === 'Changed') return 'Changed after it was sent'
  if (r.status === 'Withdrawn') return 'Taken back'
  return r.final_error ? 'Approved, not created yet' : r.doc_kind === 'Proforma' ? 'Approved' : 'Approved and final'
}
/** Sent back to the person who made it: rejected or changed, and not sent again since. */
export const toRedo = (r: ApprovalRequest): boolean => r.latest && !r.final && (r.status === 'Rejected' || r.status === 'Changed' || !!r.final_error)

const CHANGED = 'rks-invoice-approvals'
/** Tells the menu's number and any open list to read again. */
export const approvalsChanged = () => window.dispatchEvent(new Event(CHANGED))

export async function approvalList(): Promise<{ rows: ApprovalRequest[]; error: string | null }> {
  const { data, error } = await supabase.rpc('rks_invoice_approval_list')
  return { rows: Array.isArray(data) ? (data as ApprovalRequest[]) : [], error: error ? error.message : null }
}

export async function sendForApproval(invoiceId: string, kind: ApprovalKind, note?: string): Promise<string | null> {
  const { error } = await supabase.rpc('rks_invoice_approval_send', { p_invoice: invoiceId, p_kind: kind, p_note: note?.trim() || null })
  if (!error) { approvalsChanged(); playMoment('sent', 'Sent for approval', kind) }
  return error?.message ?? null
}

export interface Decision { result: 'next' | 'approved' | 'rejected' | 'closed'; next?: string; number?: string; final?: boolean; problem?: string | null; message?: string }
/** `step`: given for that approver instead of as oneself (SQL 4044). */
export async function decide(r: ApprovalRequest, approve: boolean, comment: string, step: number | null = null): Promise<{ done: Decision | null; error: string | null }> {
  const { data, error } = step
    ? await supabase.rpc('rks_invoice_approval_decide_for', { p_approval: r.id, p_step: step, p_approve: approve, p_comment: comment.trim() || null, p_seen: r.seen })
    : await supabase.rpc('rks_invoice_approval_decide', { p_approval: r.id, p_approve: approve, p_comment: comment.trim() || null, p_seen: r.seen })
  if (!error) { approvalsChanged(); window.dispatchEvent(new Event('rks-notes-refresh')) }
  return { done: error ? null : (data as Decision), error: error?.message ?? null }
}
export async function takeBack(id: string): Promise<string | null> {
  const { error } = await supabase.rpc('rks_invoice_approval_take_back', { p_approval: id })
  if (!error) approvalsChanged()
  return error?.message ?? null
}

/** The Final Checker's comment while the checkers are still at it (SQL 2840). */
export async function commentOn(id: string, comment: string): Promise<string | null> {
  const { error } = await supabase.rpc('rks_invoice_approval_comment', { p_approval: id, p_comment: comment })
  if (!error) approvalsChanged()
  return error?.message ?? null
}

/** SQL 2930 (Siddharth, 23 Dec): the Final Checker approves ahead of the checkers, or takes that back. */
export async function preApprove(r: ApprovalRequest, on: boolean, comment = ''): Promise<{ text: string; error: string | null }> {
  const { data, error } = await supabase.rpc('rks_invoice_pre_approve', { p_approval: r.id, p_on: on, p_comment: comment.trim() || null, p_seen: r.seen })
  if (!error) { approvalsChanged(); window.dispatchEvent(new Event('rks-notes-refresh')) }
  return { text: String(data ?? ''), error: error?.message ?? null }
}
/** It waits for the signed-in Final Checker even while the checkers are still at it: he can approve it ahead. */
export const canPreApprove = (r: ApprovalRequest): boolean => !!r.can_comment && !r.pre_at

/** What the person reads right after deciding. */
export function decisionLine(r: ApprovalRequest, d: Decision, comment = '', forName?: string): string {
  const doc = `${r.doc_kind} ${d.number ?? r.ref ?? ''}`.trim()
  if (d.result === 'closed') return d.message ?? 'This invoice is no longer waiting.'
  if (d.result === 'rejected') return `${doc} is rejected. ${shortName(r.sent_by ?? 'Accounts')} is told${comment.trim() ? ', with your comment.' : '. You wrote no comment.'}`
  if (d.result === 'next') return `${doc} is approved ${forName ? `for ${forName}` : 'by you'}. It still needs ${(d.next ?? '').split(' and ').map(shortName).join(' and ')}.`
  if (d.problem) return `${doc} is fully approved, but could not be created: ${d.problem}`
  return r.doc_kind === 'Proforma' ? `${doc} is fully approved. It can go to the customer.` : `${doc} is fully approved and is final.`
}

/** Which documents need the approvals, and who gives them. RKS and, from SQL 2807 (22 Dec), Kinetic; null on Fedrex. Read once per company and tab. */
const setups = new Map<string, Promise<ApprovalSetup | null>>()
export function useApprovalSetup(on = true): ApprovalSetup | null {
  const kind = useCompanyKind()
  const rks = (kind === 'rks' || kind === 'kinetic') && on
  const [setup, setSetup] = useState<ApprovalSetup | null>(null)
  useEffect(() => {
    if (!rks) { setSetup(null); return }
    let live = true
    const p = setups.get(kind) ?? Promise.resolve(supabase.rpc('rks_invoice_approval_setup')).then(({ data, error }) => {
      if (error) setups.delete(kind)
      return error ? null : ((data as ApprovalSetup | null) ?? null)
    })
    setups.set(kind, p)
    void p.then((s) => { if (live) setSetup(s) })
    return () => { live = false }
  }, [rks, kind])
  return setup
}

/** One invoice's approval state, for the invoice screen. */
export function useApprovalState(invoiceId: string | null | undefined, stamp: unknown) {
  const rks = ['rks', 'kinetic'].includes(useCompanyKind())
  const [state, setState] = useState<ApprovalState | null>(null)
  const load = useCallback(async (): Promise<ApprovalState | null> => {
    if (!rks || !invoiceId) { setState(null); return null }
    const s = (await approvalStates([invoiceId])).get(invoiceId) ?? null
    setState(s)
    return s
  }, [rks, invoiceId])
  useEffect(() => { void load() }, [load, stamp])
  return { state, reload: load }
}

/* How many invoices wait for the signed-in person: one number, read once for the menu, Home and every page that shows it (kr/073). Read on load, after each
   decision, on coming back to the tab, and every two minutes while the tab is open. */
const useCount = create<{ of: string; n: number | null | undefined }>(() => ({ of: '', n: undefined }))
const once = onceAWhile(async (of) => {
  const { data, error } = await supabase.rpc('rks_invoice_approval_count')
  if ((useAuthStore.getState().activeCompanyId ?? '') === of) useCount.setState({ of, n: error ? null : Number(data ?? 0) })
  return !error
})
const readCount = (again: boolean) => { if (document.visibilityState === 'visible') once(useAuthStore.getState().activeCompanyId ?? '', again) }
let watching = 0, stopCount: (() => void) | null = null
/** undefined while loading, null when it could not be read. `wait`: the menu's number lets the page load first. */
export function useSharedInvoiceCount(on: boolean, wait = 0): number | null | undefined {
  const company = useAuthStore((s) => s.activeCompanyId)
  useEffect(() => {
    if (!on) return
    if (!watching++) {
      const again = () => readCount(true), t = setInterval(again, 120_000)
      window.addEventListener(CHANGED, again); document.addEventListener('visibilitychange', again)
      stopCount = () => { clearInterval(t); window.removeEventListener(CHANGED, again); document.removeEventListener('visibilitychange', again) }
    }
    const first = setTimeout(() => readCount(false), wait)
    return () => { clearTimeout(first); if (!--watching) { stopCount?.(); stopCount = null } }
  }, [on, company, wait])
  const c = useCount()
  return on && c.of === (company ?? '') ? c.n : undefined
}
/** The number on the menu. */
export function useInvoiceApprovalCount(): number {
  return useSharedInvoiceCount(['rks', 'kinetic'].includes(useCompanyKind()), 1200) ?? 0
}
