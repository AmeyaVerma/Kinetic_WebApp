import { create } from 'zustand'
import { featureOn } from './features'
import { motionOn } from './motionKit'
import type { ApprovalRequest } from './invoiceApprovalStates'

/**
 * RKS "it is done" motions (25 Dec): the Paid stamp, the approval circles, a finished line leaving a list, a row sliding to its new place. The plain rules,
 * without the drawing (components/ui/doneMotion.tsx). They play only for what the person has just done on this screen, and nothing waits for them.
 */
/** RKS, and Kinetic by its switch done_motion (C14); never Fedrex. */
export const onRks = (): boolean => typeof document !== 'undefined' && (document.documentElement.getAttribute('data-tenant') === 'rks' || (document.documentElement.getAttribute('data-tenant') === 'kinetic' && featureOn('done_motion')))
export const rksMotion = (): boolean => onRks() && motionOn()

/** How long a finished line takes to slide out, and one row to reach its new place. */
export const LEAVE_MS = 220, SLIDE_MS = 420

/** The rows in the order they had when the button was pressed, with today's facts; what is new since then comes after them. */
export function inHeldOrder<T>(all: T[], shown: T[], held: string[] | null, id: (x: T) => string): T[] {
  if (!held) return shown
  const by = new Map(all.map((x) => [id(x), x])), was = new Set(held)
  return [...held.flatMap((k) => { const x = by.get(k); return x ? [x] : [] }), ...shown.filter((x) => !was.has(id(x)))]
}

/** The circles this press turned green: open before, approved now, and decided last (somebody else may have decided since the list was read). */
export function pressedSteps(before: ApprovalRequest, after: ApprovalRequest | undefined): number[] {
  const open = new Set(before.people.filter((p) => !p.decision).map((p) => p.step))
  const now = (after?.people ?? []).filter((p) => p.decision === 'Approved' && open.has(p.step))
  const last = now.map((p) => p.at ?? '').sort().pop()
  return now.filter((p) => (p.at ?? '') === last).map((p) => p.step)
}
/** own: this person's circle; final: the three join into one tick; pre: the Final Checker's own circle, ahead of the others. */
export type ApprovalPlay = 'own' | 'final' | 'pre'
/** Until the row leaves. */
export const APPROVAL_MS: Record<ApprovalPlay, number> = { own: 850, pre: 850, final: 1180 }

/** Several invoices are stamped one after another; many of them do not take longer than a few. */
export const stampGap = (n: number): number => (n > 1 ? Math.min(160, Math.round(640 / (n - 1))) : 0)

/** Invoices that became Paid by a payment recorded on this screen. A screen that shows one of them at that moment stamps it (usePaidStamp). */
export const usePaidNow = create<{ n: number; ids: string[]; /** no longer paid */ off?: boolean }>(() => ({ n: 0, ids: [] }))
export function paidNow(ids: string[]) {
  if (ids.length && onRks()) usePaidNow.setState((s) => ({ n: s.n + 1, ids, off: false }))
}
/** Its payment was removed: the stamp goes. */
export function notPaidNow(id: string) { usePaidNow.setState((s) => ({ n: s.n + 1, ids: [id], off: true })) }
