import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabaseClient'
import { useCompanyKind } from './company'
import { approvalStates, type ApprovalKind, type ApprovalRequest, type ApprovalState } from './invoiceApprovalStates'

export { approvalStates } from './invoiceApprovalStates'
export type { ApprovalKind, ApprovalPerson, ApprovalRequest, ApprovalState } from './invoiceApprovalStates'

/**
 * RKS invoice approvals (Siddharth, 22 Dec 2026, SQL 2660): Sudarshan makes the invoice; Seema, Siddharth and
 * Capt. Khurana each approve it, in any order (SQL 2830); only then is it final. The block and the record are kept by the database; this file only reads and asks.
 * Before SQL 2660 is on the database every reader here answers "nothing", so the invoice screens look and work as they did.
 */
export const APPROVALS_PATH = '/invoice-approvals'

export type ApprovalSetup = Record<ApprovalKind, boolean> & { people: string[] }

/** "Seema", "Siddharth", "Capt. Khurana": how the three are named on a small line. */
export const shortName = (n: string): string => {
  // SQL 2770: a person who is not an Admin gets "Step 1", "Step 2", "Step 3" in place of the approvers' names
  if (isStepLabel(n)) return n.trim()
  const w = n.trim().split(/\s+/)
  return /^capt\.?$/i.test(w[0] ?? '') && w.length > 1 ? `Capt. ${w[w.length - 1]}` : w[0] ?? ''
}
export const isStepLabel = (n: string | null | undefined): boolean => /^step \d+$/i.test(String(n ?? '').trim())
/** SQL 2830: the three approve in any order, so a request waits on everyone who has not decided yet. */
const stillOpen = (r: ApprovalRequest) => r.people.filter((p) => !p.decision)
/** "waiting for Seema and Capt. Khurana"; for staff, who see no names, "1 of 3 steps approved". */
export function waitingLine(r: ApprovalRequest): string {
  const open = stillOpen(r)
  if (open.some((p) => isStepLabel(p.name))) return `${r.people.length - open.length} of ${r.people.length} steps approved`
  return `waiting for ${open.map((p) => shortName(p.name)).join(' and ') || 'the approver'}`
}

/** The total as the invoice PDF prints it: 3,09,938.00 in rupees, 309,938.00 in any other currency. */
export const requestTotal = (r: Pick<ApprovalRequest, 'total' | 'currency'>): string =>
  Number(r.total || 0).toLocaleString(r.currency === 'INR' ? 'en-IN' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** One short line on where a request stands. */
export function stateLine(r: ApprovalRequest): string {
  if (r.status === 'Waiting') return r.for_me ? 'Waiting for you' : waitingLine(r).replace(/^w/, 'W')
  if (r.status === 'Rejected') {
    const who = r.people.find((p) => p.decision === 'Rejected')?.name ?? 'an approver'
    return isStepLabel(who) ? `Rejected at ${who}` : `Rejected by ${shortName(who)}`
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
  if (d.result === 'next') return `${doc} is approved by you. It still needs ${(d.next ?? '').split(' and ').map(shortName).join(' and ')}.`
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

/** How many invoices wait for the signed-in person: the number on the menu. Read on load, after each decision, on coming back to the tab,
    and every two minutes while the tab is open. */
export function useInvoiceApprovalCount(): number {
  const rks = ['rks', 'kinetic'].includes(useCompanyKind())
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
