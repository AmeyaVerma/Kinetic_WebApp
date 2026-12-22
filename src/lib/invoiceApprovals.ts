import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabaseClient'
import { useCompanyKind } from './company'

/**
 * RKS invoice approvals (Siddharth, 22 Dec 2026, SQL 2650): Sudarshan makes the invoice, Seema approves, then Siddharth, then
 * Capt. Khurana; only then is it final. The order, the block and the record are kept by the database; this file only reads and asks.
 * Before SQL 2650 is on the database every reader here answers "nothing", so the invoice screens look and work as they did.
 */
export const APPROVALS_PATH = '/invoice-approvals'

export type ApprovalKind = 'Proforma' | 'Tax Invoice' | 'Credit Note' | 'Debit Note'
export interface ApprovalPerson { step: number; name: string; decision: 'Approved' | 'Rejected' | null; comment: string | null; at: string | null }
export interface ApprovalRequest {
  id: string; invoice_id: string; doc_kind: ApprovalKind; status: 'Waiting' | 'Approved' | 'Rejected' | 'Changed' | 'Withdrawn'; step: number
  /** what the approver opened: the database refuses a decision on anything else */
  seen: string
  ref: string | null; party: string | null; currency: string; total: number; invoice_date: string | null; ff_id: string | null; booking: string | null
  sent_by: string | null; sent_by_me: boolean; sent_note: string | null; sent_at: string; closed_at: string | null
  final: boolean; final_error: string | null; for_me: boolean; latest: boolean; people: ApprovalPerson[]
}
/** hold: this document may not go out as it stands. needs_final: it needs the approvals before it can be made final. */
export interface ApprovalState { invoice_id: string; hold: boolean; needs_final: boolean; request: ApprovalRequest | null }
export type ApprovalSetup = Record<ApprovalKind, boolean> & { people: [string, string, string] }

/** "Seema", "Siddharth", "Capt. Khurana": how the three are named on a small line. */
export const shortName = (n: string): string => {
  const w = n.trim().split(/\s+/)
  return /^capt\.?$/i.test(w[0] ?? '') && w.length > 1 ? `Capt. ${w[w.length - 1]}` : w[0] ?? ''
}
export const waitingOn = (r: ApprovalRequest): string => r.people.find((p) => p.step === r.step)?.name ?? 'the approver'

/** One short line on where a request stands. */
export function stateLine(r: ApprovalRequest): string {
  if (r.status === 'Waiting') return r.for_me ? 'Waiting for you' : `Waiting for ${shortName(waitingOn(r))}`
  if (r.status === 'Rejected') return `Rejected by ${shortName(r.people.find((p) => p.decision === 'Rejected')?.name ?? 'an approver')}`
  if (r.status === 'Changed') return 'Changed after it was sent'
  if (r.status === 'Withdrawn') return 'Taken back'
  return r.final_error ? 'Approved, not created yet' : r.doc_kind === 'Proforma' ? 'Approved' : 'Approved and final'
}
/** Sent back to the person who made it: rejected or changed, and not sent again since. */
export const toRedo = (r: ApprovalRequest): boolean => r.latest && !r.final && (r.status === 'Rejected' || r.status === 'Changed' || !!r.final_error)

const CHANGED = 'rks-invoice-approvals'
/** Tells the menu's number and any open list to read again. */
export const approvalsChanged = () => window.dispatchEvent(new Event(CHANGED))

export async function approvalStates(ids: string[]): Promise<Map<string, ApprovalState>> {
  if (!ids.length) return new Map()
  const { data, error } = await supabase.rpc('rks_invoice_approval_states', { p_ids: ids })
  if (error || !Array.isArray(data)) return new Map()
  return new Map((data as ApprovalState[]).map((s) => [s.invoice_id, s]))
}

export async function approvalList(): Promise<{ rows: ApprovalRequest[]; error: string | null }> {
  const { data, error } = await supabase.rpc('rks_invoice_approval_list')
  return { rows: Array.isArray(data) ? (data as ApprovalRequest[]) : [], error: error ? error.message : null }
}

export async function sendForApproval(invoiceId: string, kind: ApprovalKind, note?: string): Promise<string | null> {
  const { error } = await supabase.rpc('rks_invoice_approval_send', { p_invoice: invoiceId, p_kind: kind, p_note: note?.trim() || null })
  if (!error) approvalsChanged()
  return error?.message ?? null
}

export interface Decision { result: 'next' | 'approved' | 'rejected' | 'closed'; next?: string; number?: string; final?: boolean; problem?: string | null; message?: string }
export async function decide(r: ApprovalRequest, approve: boolean, comment: string): Promise<{ done: Decision | null; error: string | null }> {
  const { data, error } = await supabase.rpc('rks_invoice_approval_decide', { p_approval: r.id, p_approve: approve, p_comment: comment.trim() || null, p_seen: r.seen })
  if (!error) { approvalsChanged(); window.dispatchEvent(new Event('rks-notes-refresh')) }
  return { done: error ? null : (data as Decision), error: error?.message ?? null }
}
export async function takeBack(id: string): Promise<string | null> {
  const { error } = await supabase.rpc('rks_invoice_approval_take_back', { p_approval: id })
  if (!error) approvalsChanged()
  return error?.message ?? null
}

/** What the person reads right after deciding. */
export function decisionLine(r: ApprovalRequest, d: Decision): string {
  const doc = `${r.doc_kind} ${d.number ?? r.ref ?? ''}`.trim()
  if (d.result === 'closed') return d.message ?? 'This invoice is no longer waiting.'
  if (d.result === 'rejected') return `${doc} is rejected. ${shortName(r.sent_by ?? 'Accounts')} is told, with your comment.`
  if (d.result === 'next') return `${doc} is approved by you. It is now with ${shortName(d.next ?? '')}.`
  if (d.problem) return `${doc} is approved by all three, but could not be created: ${d.problem}`
  return r.doc_kind === 'Proforma' ? `${doc} is approved by all three. It can go to the customer.` : `${doc} is approved by all three and is final.`
}

/** Which documents need the approvals, and who gives them. Null on Kinetic and Fedrex, and before SQL 2650. Read once per company and tab. */
const setups = new Map<string, Promise<ApprovalSetup | null>>()
export function useApprovalSetup(on = true): ApprovalSetup | null {
  const rks = useCompanyKind() === 'rks' && on
  const [setup, setSetup] = useState<ApprovalSetup | null>(null)
  useEffect(() => {
    if (!rks) { setSetup(null); return }
    let live = true
    const p = setups.get('rks') ?? Promise.resolve(supabase.rpc('rks_invoice_approval_setup')).then(({ data, error }) => {
      if (error) setups.delete('rks')
      return error ? null : ((data as ApprovalSetup | null) ?? null)
    })
    setups.set('rks', p)
    void p.then((s) => { if (live) setSetup(s) })
    return () => { live = false }
  }, [rks])
  return setup
}

/** One invoice's approval state, for the invoice screen. */
export function useApprovalState(invoiceId: string | null | undefined, stamp: unknown) {
  const rks = useCompanyKind() === 'rks'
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

/** How many invoices wait for the signed-in person: the number on the menu. Read on load, after each decision, on coming back to the tab,
    and every two minutes while the tab is open. */
export function useInvoiceApprovalCount(): number {
  const rks = useCompanyKind() === 'rks'
  const [n, setN] = useState(0)
  useEffect(() => {
    if (!rks) { setN(0); return }
    let live = true
    const read = () => {
      if (document.visibilityState !== 'visible') return
      void Promise.resolve(supabase.rpc('rks_invoice_approval_count')).then(({ data, error }) => { if (live) setN(error ? 0 : Number(data ?? 0)) }, () => undefined)
    }
    const first = setTimeout(read, 1200)
    const t = setInterval(read, 120_000)
    window.addEventListener(CHANGED, read)
    document.addEventListener('visibilitychange', read)
    return () => { live = false; clearTimeout(first); clearInterval(t); window.removeEventListener(CHANGED, read); document.removeEventListener('visibilitychange', read) }
  }, [rks])
  return n
}
